/**
 * Entrada na comunidade por código. Cada uma tem dois: o de entrada (joiner), aprovado por qualquer
 * pessoa da equipe, e o da equipe (admin), aprovado só por quem é responsável. A mesma conta pode
 * ser joiner em umas e equipe em outras, mas tem um papel só em cada comunidade.
 */

import { z } from "zod";
import type { MeuPedidoEntrada, PedidoEntrada } from "../src/app/lib/comunidade-types";
import { avisarIdade, idadeDe } from "../src/app/lib/auth";
import { LIMITES, tentar } from "./auth/limite";
import { continuarOndeEsta } from "./auth/usuario";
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

// ── Quem pede ────────────────────────────────────────────────────────────────

/** Compras (SQL) da conta na comunidade: quem tem não pode passar para a equipe dela. */
const COMPROU = (comunidade: string, conta: string) => `(
  EXISTS (SELECT 1 FROM pedidos_mercari WHERE comunidade_id = ${comunidade} AND joiner_id = ${conta})
  OR EXISTS (SELECT 1 FROM claims k JOIN cegs g ON g.id = k.ceg_id
              WHERE g.comunidade_id = ${comunidade} AND k.joiner_id = ${conta}
                AND k.status <> 'REJEITADO')
  OR EXISTS (SELECT 1 FROM envios WHERE comunidade_id = ${comunidade} AND joiner_id = ${conta}))`;

const NA_EQUIPE = (comunidade: string, conta: string) => `EXISTS (SELECT 1 FROM comunidade_membros
  WHERE comunidade_id = ${comunidade} AND user_id = ${conta})`;

/** O último pedido em cada comunidade, se ainda não foi aprovado. */
async function meus({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT p.id, p.papel, p.status, p.criado_em AS criadoEm, c.nome AS comunidade
         FROM comunidade_pedidos p JOIN comunidades c ON c.id = p.comunidade_id
        WHERE p.joiner_id = ?1 AND p.status <> 'APROVADO'
          AND p.rowid = (SELECT MAX(rowid) FROM comunidade_pedidos
                          WHERE joiner_id = ?1 AND comunidade_id = p.comunidade_id)
          AND NOT ${NA_EQUIPE("p.comunidade_id", "?1")}
          AND (p.papel = 'ADMIN' OR NOT EXISTS (SELECT 1 FROM comunidade_joiners j
                 WHERE j.joiner_id = ?1 AND j.comunidade_id = p.comunidade_id))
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

const MSG_COMPROU = (nome: string) =>
  `esta conta já compra na ${nome} como joiner e não pode entrar na equipe da mesma comunidade.`;

async function pedir({ db, user, sessao, request }: Ctx) {
  const { codigo } = await corpo(request, CodigoSchema);
  // Contra adivinhação de códigos
  if (!(await tentar(db, `entrada:${user.id}`, LIMITES.entrada))) {
    throw new ErroHttp(429, "muitas tentativas. aguarde uma hora e tente de novo.");
  }
  const c = await db
    .prepare(
      `SELECT c.id, c.nome, c.gom_id, c.codigo_equipe = ?1 AS equipe,
              ${NA_EQUIPE("c.id", "?2")} AS na_equipe, ${COMPROU("c.id", "?2")} AS comprou,
              EXISTS (SELECT 1 FROM comunidade_joiners j
                WHERE j.comunidade_id = c.id AND j.joiner_id = ?2) AS participa
         FROM comunidades c WHERE c.codigo_entrada = ?1 OR c.codigo_equipe = ?1`,
    )
    .bind(codigo, user.id)
    .first<{
      id: string;
      nome: string;
      gom_id: string;
      equipe: number;
      na_equipe: number;
      comprou: number;
      participa: number;
    }>();
  if (!c) throw new ErroHttp(404, "código não encontrado. confira com a equipe da comunidade.");
  // O vínculo com a equipe fica guardado quando a administração tira o acesso de GOM da conta
  if (c.na_equipe && sessao.row.role !== "GOM") {
    throw new ErroHttp(
      409,
      `sua conta está na equipe da ${c.nome}, com o acesso pausado. fale com o suporte da KNODORI.`,
    );
  }
  if (c.na_equipe) throw new ErroHttp(409, `você já faz parte da equipe da ${c.nome}.`);
  if (c.equipe && c.comprou) throw new ErroHttp(409, MSG_COMPROU(c.nome));
  if (!c.equipe && c.participa) throw new ErroHttp(409, `você já participa da ${c.nome}.`);
  const id = novoId("ent");
  const idade = idadeDe(sessao.row.nascimento);
  const nota = avisarIdade(idade) ? ` atenção: a pessoa informou ter ${idade} anos.` : "";
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO comunidade_pedidos (id, comunidade_id, joiner_id, papel) VALUES (?, ?, ?, ?)`,
        )
        .bind(id, c.id, user.id, c.equipe ? "ADMIN" : "JOINER"),
      auditar(
        db,
        user,
        "COMUNIDADE",
        `pediu para entrar na ${c.equipe ? "equipe da comunidade" : "comunidade"}`,
        id,
        c.id,
      ),
      c.equipe
        ? notificar(
            db,
            c.gom_id,
            {
              tipo: "MODERACAO",
              titulo: "pedido para entrar na equipe",
              mensagem: `${user.username} usou o código da equipe e quer ser admin da ${c.nome}.${nota}`,
              link: "/membros",
              comunidadeId: c.id,
            },
            "GOM",
          )
        : notificarEquipe(db, c.id, {
            tipo: "MODERACAO",
            titulo: "pedido para entrar na comunidade",
            mensagem: `${user.username} usou o código e espera a sua aprovação.${nota}`,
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
      `SELECT p.id, p.papel, p.criado_em, u.nascimento, u.nome, u.username, ${avatarSql("u")} AS avatar
         FROM comunidade_pedidos p JOIN users u ON u.id = p.joiner_id
        WHERE p.comunidade_id = ? AND p.status = 'PENDENTE' AND u.status = 'ATIVO'
          AND (p.papel = 'JOINER' OR ?)
        ORDER BY p.criado_em LIMIT 200`,
    )
    .bind(comunidadeDaSessao(user), user.papel === "DONA" ? 1 : 0)
    .all<{
      id: string;
      papel: PedidoEntrada["papel"];
      nascimento: string | null;
      criado_em: string;
      nome: string;
      username: string;
      avatar: string | null;
    }>();
  return json(
    results.map((r): PedidoEntrada => ({
      id: r.id,
      papel: r.papel,
      idade: idadeDe(r.nascimento) ?? undefined,
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar ?? undefined,
      criadoEm: r.criado_em,
    })),
  );
}

/** Passa a conta para a equipe, como admin. Quem só participava como joiner deixa de ser joiner ali. */
const entrarNaEquipe = (db: D1Database, contaId: string, comunidadeId: string, porId: string) => [
  db
    .prepare(
      `INSERT INTO comunidade_membros
         (id, comunidade_id, user_id, email, nome, username, papel, status, adicionado_por_id)
       SELECT ?, ?, id, email, nome, username, 'ADMIN', 'ATIVO', ? FROM users WHERE id = ?`,
    )
    .bind(novoId("mem"), comunidadeId, porId, contaId),
  db.prepare(`UPDATE users SET role = 'GOM' WHERE id = ?`).bind(contaId),
  db
    .prepare(`DELETE FROM comunidade_joiners WHERE comunidade_id = ? AND joiner_id = ?`)
    .bind(comunidadeId, contaId),
  continuarOndeEsta(db, contaId),
];

const decidir = (aprovar: boolean) =>
  async function ({ db, user, params }: Ctx) {
    const comunidadeId = comunidadeDaSessao(user);
    const p = await db
      .prepare(
        `SELECT p.id, p.papel, p.joiner_id, u.username, c.nome AS comunidade FROM comunidade_pedidos p
           JOIN users u ON u.id = p.joiner_id JOIN comunidades c ON c.id = p.comunidade_id
          WHERE p.id = ? AND p.comunidade_id = ?`,
      )
      .bind(params["id"], comunidadeId)
      .first<{
        id: string;
        papel: PedidoEntrada["papel"];
        joiner_id: string;
        username: string;
        comunidade: string;
      }>();
    if (!p) throw naoEncontrado();
    const equipe = p.papel === "ADMIN";
    if (equipe) comunidadeDaDona(user);
    const montar = await mensagensDaEquipe(db, user);
    await transacao(
      db,
      {
        // A conta pode ter comprado, entrado na equipe ou sido suspensa enquanto esperava
        sql: `EXISTS (SELECT 1 FROM comunidade_pedidos WHERE id = ?1 AND status = 'PENDENTE')
          ${
            aprovar
              ? `AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND role <> 'ADMIN' AND status = 'ATIVO')
                 AND NOT ${NA_EQUIPE("?3", "?2")} ${equipe ? `AND NOT ${COMPROU("?3", "?2")}` : ""}`
              : ""
          }`,
        binds: aprovar ? [p.id, p.joiner_id, comunidadeId] : [p.id],
      },
      equipe && aprovar
        ? "não dá para aprovar: o pedido já foi respondido ou a conta já compra nesta comunidade."
        : "este pedido já foi respondido ou a conta não pode mais entrar.",
      [
        db
          .prepare(
            `UPDATE comunidade_pedidos SET status = ?, decidido_por_id = ?, decidido_em = ?
              WHERE id = ?`,
          )
          .bind(aprovar ? "APROVADO" : "RECUSADO", user.id, agoraIso(), p.id),
        ...(aprovar && equipe ? entrarNaEquipe(db, p.joiner_id, comunidadeId, user.id) : []),
        ...(aprovar && !equipe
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
          `${aprovar ? "aprovou" : "recusou"} a entrada de ${p.username}${equipe ? " na equipe" : ""}`,
          p.id,
        ),
        notificar(
          db,
          p.joiner_id,
          aprovar
            ? {
                comunidadeId,
                tipo: "MODERACAO",
                titulo: `você entrou na ${equipe ? "equipe da " : ""}${p.comunidade}`,
                mensagem: equipe
                  ? "a comunidade já aparece no menu da sua foto."
                  : montar("entrada_aprovada", {}),
                link: equipe ? "/inicio" : "/vitrine",
              }
            : {
                comunidadeId: null,
                tipo: "MODERACAO",
                titulo: "pedido de entrada recusado",
                mensagem: `a equipe da ${p.comunidade} não aprovou sua entrada. se achar que foi engano, fale com a equipe.`,
                link: "/preferencias",
              },
          aprovar && equipe ? "GOM" : "JOINER",
        ),
      ],
    );
    return json({ ok: true });
  };

const NovoCodigoSchema = z.object({ equipe: z.boolean().default(false) });

/** Troca um dos códigos: o antigo para de funcionar, e os pedidos já feitos continuam. */
async function novoCodigo({ db, user, request }: Ctx) {
  const id = comunidadeDaDona(user);
  const { equipe } = await corpo(request, NovoCodigoSchema);
  await db.batch([
    db
      .prepare(
        `UPDATE comunidades SET ${
          equipe
            ? "codigo_equipe = 'EQ' || upper(hex(randomblob(4)))"
            : "codigo_entrada = upper(hex(randomblob(4)))"
        },
                atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
      )
      .bind(user.id, agoraIso(), id),
    auditar(
      db,
      user,
      "COMUNIDADE",
      `gerou um novo código ${equipe ? "da equipe" : "de entrada"}`,
      id,
    ),
  ]);
  return json({ ok: true });
}

export const rotasEntrada = [
  rota("GET", "/api/entrada", ["GOM", "JOINER"], meus),
  rota("POST", "/api/entrada", ["GOM", "JOINER"], pedir),
  rota("DELETE", "/api/entrada/:id", ["GOM", "JOINER"], desistir),
  rota("GET", "/api/comunidade/pedidos", ["GOM"], pendentes),
  rota("POST", "/api/comunidade/pedidos/:id/aprovar", ["GOM"], decidir(true)),
  rota("POST", "/api/comunidade/pedidos/:id/recusar", ["GOM"], decidir(false)),
  rota("POST", "/api/comunidade/codigo", ["GOM"], novoCodigo),
];
