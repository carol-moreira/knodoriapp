/** Entrada na comunidade: a joiner digita o código que pediu à GOM e a equipe aprova o pedido. */

import { z } from "zod";
import type { MeuPedidoEntrada, PedidoEntrada } from "../src/app/lib/comunidade-types";
import { LIMITES, tentar } from "./auth/limite";
import {
  auditar,
  avatarSql,
  notificar,
  notificarEquipe,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { comunidadeDaDona } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

// ── Joiner ──────────────────────────────────────────────────────────────────

/** O último pedido em cada comunidade de que ela ainda não participa. */
async function meus({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.status, p.criado_em AS criadoEm, c.nome AS comunidade
         FROM comunidade_pedidos p JOIN comunidades c ON c.id = p.comunidade_id
        WHERE p.joiner_id = ?1 AND p.status <> 'APROVADO'
          AND p.rowid = (SELECT MAX(rowid) FROM comunidade_pedidos
                          WHERE joiner_id = ?1 AND comunidade_id = p.comunidade_id)
          AND NOT EXISTS (SELECT 1 FROM comunidade_joiners j
                           WHERE j.joiner_id = ?1 AND j.comunidade_id = p.comunidade_id)
        ORDER BY p.criado_em DESC LIMIT 20`,
    )
    .bind(user.id)
    .all<MeuPedidoEntrada>();
  return json(results);
}

const CodigoSchema = z.object({
  codigo: z
    .string()
    .max(40)
    .transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, ""))
    .refine((s) => s.length > 0, "digite o código da comunidade."),
});

async function pedir({ db, user, request }: Ctx) {
  const { codigo } = await corpo(request, CodigoSchema);
  // Contra adivinhação de códigos
  if (!(await tentar(db, `entrada:${user.id}`, LIMITES.entrada))) {
    throw new ErroHttp(429, "muitas tentativas. aguarde uma hora e tente de novo.");
  }
  const c = await db
    .prepare(
      `SELECT c.id, c.nome, EXISTS (SELECT 1 FROM comunidade_joiners j
                WHERE j.comunidade_id = c.id AND j.joiner_id = ?2) AS participa
         FROM comunidades c WHERE c.codigo_entrada = ?1`,
    )
    .bind(codigo, user.id)
    .first<{ id: string; nome: string; participa: number }>();
  if (!c) throw new ErroHttp(404, "código não encontrado. confira com a equipe da comunidade.");
  if (c.participa) throw new ErroHttp(409, `você já participa da ${c.nome}.`);
  const id = novoId("ent");
  try {
    await db.batch([
      db
        .prepare(`INSERT INTO comunidade_pedidos (id, comunidade_id, joiner_id) VALUES (?, ?, ?)`)
        .bind(id, c.id, user.id),
      auditar(db, user, "COMUNIDADE", "pediu para entrar na comunidade", id, c.id),
      notificarEquipe(db, c.id, {
        tipo: "MODERACAO",
        titulo: "pedido para entrar na comunidade",
        mensagem: `${user.username} usou o código e espera a sua aprovação.`,
        link: "/membros",
      }),
    ]);
  } catch (e) {
    if (violouUnique(e)) {
      throw new ErroHttp(409, "seu pedido já foi enviado. agora é só esperar a aprovação.");
    }
    throw e;
  }
  return json({ id, comunidade: c.nome }, 201);
}

async function desistir({ db, user, params }: Ctx) {
  const { meta } = await db
    .prepare(
      `DELETE FROM comunidade_pedidos WHERE id = ? AND joiner_id = ? AND status = 'PENDENTE'`,
    )
    .bind(params["id"], user.id)
    .run();
  if (!meta.changes) throw naoEncontrado();
  return json({ ok: true });
}

// ── Equipe ──────────────────────────────────────────────────────────────────

async function pendentes({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.criado_em, u.nome, u.username, ${avatarSql("u")} AS avatar
         FROM comunidade_pedidos p JOIN users u ON u.id = p.joiner_id
        WHERE p.comunidade_id = ? AND p.status = 'PENDENTE' AND u.status = 'ATIVO'
        ORDER BY p.criado_em LIMIT 200`,
    )
    .bind(comunidadeDaSessao(user))
    .all<{
      id: string;
      criado_em: string;
      nome: string;
      username: string;
      avatar: string | null;
    }>();
  return json(
    results.map((r): PedidoEntrada => ({
      id: r.id,
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar ?? undefined,
      criadoEm: r.criado_em,
    })),
  );
}

const decidir = (aprovar: boolean) =>
  async function ({ db, user, params }: Ctx) {
    const comunidadeId = comunidadeDaSessao(user);
    const p = await db
      .prepare(
        `SELECT p.id, p.joiner_id, u.username, c.nome AS comunidade FROM comunidade_pedidos p
           JOIN users u ON u.id = p.joiner_id JOIN comunidades c ON c.id = p.comunidade_id
          WHERE p.id = ? AND p.comunidade_id = ?`,
      )
      .bind(params["id"], comunidadeId)
      .first<{ id: string; joiner_id: string; username: string; comunidade: string }>();
    if (!p) throw naoEncontrado();
    const montar = await mensagensDaEquipe(db, user);
    await transacao(
      db,
      {
        // A conta pode ter virado GOM ou sido suspensa enquanto esperava
        sql: `EXISTS (SELECT 1 FROM comunidade_pedidos WHERE id = ? AND status = 'PENDENTE')
          ${aprovar ? "AND EXISTS (SELECT 1 FROM users WHERE id = ? AND role = 'JOINER' AND status = 'ATIVO')" : ""}`,
        binds: aprovar ? [p.id, p.joiner_id] : [p.id],
      },
      "este pedido já foi respondido ou a conta não pode mais entrar.",
      [
        db
          .prepare(
            `UPDATE comunidade_pedidos SET status = ?, decidido_por_id = ?, decidido_em = ?
              WHERE id = ?`,
          )
          .bind(aprovar ? "APROVADO" : "RECUSADO", user.id, agoraIso(), p.id),
        ...(aprovar
          ? [
              db
                .prepare(
                  `INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id)
                   VALUES (?, ?)`,
                )
                .bind(comunidadeId, p.joiner_id),
            ]
          : []),
        auditar(
          db,
          user,
          "COMUNIDADE",
          `${aprovar ? "aprovou" : "recusou"} a entrada de ${p.username}`,
          p.id,
        ),
        notificar(
          db,
          p.joiner_id,
          aprovar
            ? {
                comunidadeId,
                tipo: "MODERACAO",
                titulo: `você entrou na ${p.comunidade}`,
                mensagem: montar("entrada_aprovada", {}),
                link: "/vitrine",
              }
            : {
                comunidadeId: null,
                tipo: "MODERACAO",
                titulo: "pedido de entrada recusado",
                mensagem: `a equipe da ${p.comunidade} não aprovou sua entrada. se achar que foi engano, fale com a equipe.`,
                link: "/vitrine",
              },
        ),
      ],
    );
    return json({ ok: true });
  };

/** Troca o código: o antigo para de funcionar, e os pedidos já feitos continuam. */
async function novoCodigo({ db, user }: Ctx) {
  const id = comunidadeDaDona(user);
  await db.batch([
    db
      .prepare(
        `UPDATE comunidades SET codigo_entrada = upper(hex(randomblob(4))),
                atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
      )
      .bind(user.id, agoraIso(), id),
    auditar(db, user, "COMUNIDADE", "gerou um novo código de entrada", id),
  ]);
  return json({ ok: true });
}

export const rotasEntrada = [
  rota("GET", "/api/entrada", ["JOINER"], meus),
  rota("POST", "/api/entrada", ["JOINER"], pedir),
  rota("DELETE", "/api/entrada/:id", ["JOINER"], desistir),
  rota("GET", "/api/comunidade/pedidos", ["GOM"], pendentes),
  rota("POST", "/api/comunidade/pedidos/:id/aprovar", ["GOM"], decidir(true)),
  rota("POST", "/api/comunidade/pedidos/:id/recusar", ["GOM"], decidir(false)),
  rota("POST", "/api/comunidade/codigo", ["GOM"], novoCodigo),
];
