/**
 * Entrada na comunidade. A aberta recebe qualquer conta na hora, pela tela de comunidades do dori.club.
 * A trancada precisa do código de entrada e da aprovação da equipe. Para ser admin, sempre com o código
 * da equipe e a aprovação de quem é responsável. A mesma conta pode
 * ser joiner em umas e equipe em outras. Quem é da equipe atrela itens a si sem código
 * (ver itens-da-equipe.ts), e joiner que entra na equipe continua com as compras.
 */

import { z } from "zod";
import type { MeuPedidoEntrada, PedidoEntrada } from "../src/app/lib/comunidade-types";
import { avisarIdade, idadeDe } from "../src/app/lib/auth";
import type { ComunidadeNoClub, Entrada } from "../src/app/lib/club";
import { LIMITES, tentar } from "./auth/limite";
import { continuarOndeEsta } from "./auth/usuario";
import { NA_VITRINE } from "./avulsos";
import {
  auditar,
  avatarSql,
  notificar,
  notificarEquipe,
  novoId,
  transacao,
  urlDaLogo,
  violouUnique,
} from "./comum";
import { comunidadeDaDona } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { TODAS, comunidadeDaSessao, rota, type Ctx } from "./rotas";

// ── Quem pede ────────────────────────────────────────────────────────────────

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

/** A comunidade e o que liga a conta (?2) a ela. */
const ALVO = `c.id, c.nome, c.gom_id, c.trancada, ${NA_EQUIPE("c.id", "?2")} AS na_equipe,
  EXISTS (SELECT 1 FROM comunidade_joiners j
    WHERE j.comunidade_id = c.id AND j.joiner_id = ?2) AS participa,
  (EXISTS (SELECT 1 FROM moderacao_solicitacoes m
     WHERE m.comunidade_id = c.id AND m.joiner_id = ?2 AND m.status = 'APROVADA')
   OR COALESCE((SELECT p.status FROM comunidade_pedidos p
     WHERE p.comunidade_id = c.id AND p.joiner_id = ?2 AND p.papel = 'JOINER' AND p.status <> 'PENDENTE'
     ORDER BY p.rowid DESC LIMIT 1), '') = 'RECUSADO') AS barrada`;

interface Alvo {
  id: string;
  nome: string;
  gom_id: string;
  trancada: number;
  na_equipe: number;
  participa: number;
  /** Já foi removida dali, ou a equipe recusou o último pedido: mesmo aberta, passa por aprovação. */
  barrada: number;
}

function conferirVinculo({ sessao }: Ctx, c: Alvo, equipe: boolean): void {
  // O vínculo com a equipe fica guardado quando a administração tira o acesso de GOM da conta
  if (c.na_equipe && sessao.row.role !== "GOM") {
    throw new ErroHttp(
      409,
      `sua conta está na equipe da ${c.nome}, com o acesso pausado. fale com o suporte da KNODORI.`,
    );
  }
  if (c.na_equipe) {
    throw new ErroHttp(
      409,
      `você já faz parte da equipe da ${c.nome}.` +
        (equipe ? "" : " para ficar com um item, use 'atrelar a mim' no banco de itens ou na CEG."),
    );
  }
  if (!equipe && c.participa) throw new ErroHttp(409, `você já participa da ${c.nome}.`);
}

/** Só a idade de quem tem até 16 anos vai no aviso. */
function notaDaIdade({ sessao }: Ctx): string {
  const idade = idadeDe(sessao.row.nascimento);
  return avisarIdade(idade) ? ` atenção: a pessoa informou ter ${idade} anos.` : "";
}

/** Comunidade aberta: a pessoa vira joiner na hora, e a equipe fica sabendo. */
async function entrarDireto(ctx: Ctx, c: Alvo) {
  const { db, user } = ctx;
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM comunidades WHERE id = ?1 AND trancada = 0)
            AND NOT ${NA_EQUIPE("?1", "?2")}`,
      binds: [c.id, user.id],
    },
    "a comunidade foi trancada agora. peça o código para a equipe.",
    [
      db
        .prepare(
          `INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id) VALUES (?, ?)`,
        )
        .bind(c.id, user.id),
      // Um pedido feito enquanto estava trancada não fica esperando à toa
      db
        .prepare(
          `UPDATE comunidade_pedidos SET status = 'APROVADO', decidido_em = ?
            WHERE comunidade_id = ? AND joiner_id = ? AND papel = 'JOINER' AND status = 'PENDENTE'`,
        )
        .bind(agoraIso(), c.id, user.id),
      auditar(db, user, "COMUNIDADE", "entrou na comunidade", c.id, c.id),
      notificarEquipe(db, c.id, {
        tipo: "MODERACAO",
        titulo: "mais uma pessoa na comunidade",
        mensagem: `${user.username} entrou na ${c.nome}.${notaDaIdade(ctx)}`,
        link: "/membros",
      }),
    ],
  );
  return json({ comunidadeId: c.id, comunidade: c.nome, entrou: true } satisfies Entrada, 201);
}

/** Fica esperando a aprovação da equipe ou, para ser admin, de quem é responsável. */
async function enviarPedido(ctx: Ctx, c: Alvo, equipe: boolean) {
  const { db, user } = ctx;
  const id = novoId("ent");
  const nota = notaDaIdade(ctx);
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO comunidade_pedidos (id, comunidade_id, joiner_id, papel) VALUES (?, ?, ?, ?)`,
        )
        .bind(id, c.id, user.id, equipe ? "ADMIN" : "JOINER"),
      auditar(
        db,
        user,
        "COMUNIDADE",
        `pediu para entrar na ${equipe ? "equipe da comunidade" : "comunidade"}`,
        id,
        c.id,
      ),
      equipe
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
            mensagem: `${user.username} quer entrar e espera a sua aprovação.${
              c.barrada ? " a pessoa já saiu ou teve um pedido recusado antes." : ""
            }${nota}`,
            link: "/membros",
          }),
    ]);
  } catch (e) {
    if (violouUnique(e)) {
      throw new ErroHttp(409, "seu pedido já foi enviado. agora é só esperar a aprovação.");
    }
    throw e;
  }
  return json({ comunidadeId: c.id, comunidade: c.nome, entrou: false } satisfies Entrada, 201);
}

/** POST /api/entrada: com um código, de joiner ou da equipe. */
async function pedir(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { codigo } = await corpo(request, CodigoSchema);
  // Contra adivinhação de códigos
  if (!(await tentar(db, `entrada:${user.id}`, LIMITES.entrada))) {
    throw new ErroHttp(429, "muitas tentativas. aguarde uma hora e tente de novo.");
  }
  const c = await db
    .prepare(
      `SELECT ${ALVO}, c.codigo_equipe = ?1 AS equipe
         FROM comunidades c WHERE c.codigo_entrada = ?1 OR c.codigo_equipe = ?1`,
    )
    .bind(codigo, user.id)
    .first<Alvo & { equipe: number }>();
  if (!c) throw new ErroHttp(404, "código não encontrado. confira com a equipe da comunidade.");
  const equipe = !!c.equipe;
  conferirVinculo(ctx, c, equipe);
  return equipe || c.trancada || c.barrada ? enviarPedido(ctx, c, equipe) : entrarDireto(ctx, c);
}

/** POST /api/club/comunidades/:id/entrar: sem código, só na que está aberta. */
async function entrar(ctx: Ctx) {
  const { db, user, params } = ctx;
  const c = await db
    .prepare(
      `SELECT ${ALVO} FROM comunidades c JOIN users g ON g.id = c.gom_id
        WHERE c.id = ?1 AND g.status = 'ATIVO'`,
    )
    .bind(params["id"], user.id)
    .first<Alvo>();
  if (!c) throw naoEncontrado();
  conferirVinculo(ctx, c, false);
  if (c.trancada) {
    throw new ErroHttp(409, "esta comunidade está trancada. peça o código para a equipe.");
  }
  if (!(await tentar(db, `entrar:${user.id}`, LIMITES.entrar))) {
    throw new ErroHttp(429, "você entrou em muitas comunidades. aguarde uma hora.");
  }
  return c.barrada ? enviarPedido(ctx, c, false) : entrarDireto(ctx, c);
}

/** GET /api/club/comunidades: todas da plataforma, só com o que é público. */
async function comunidades({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.nome, c.instagram, c.logo_key, c.trancada,
              CASE g.perfil_privado WHEN 0 THEN g.username END AS responsavel,
              (SELECT COUNT(*) FROM comunidade_joiners j JOIN users u ON u.id = j.joiner_id
                WHERE j.comunidade_id = c.id AND u.status = 'ATIVO') AS joiners,
              (SELECT COUNT(*) FROM cegs x WHERE x.comunidade_id = c.id AND x.status = 'ABERTA'
                  AND x.avulsos = 0 AND x.tipo <> 'CAIXA_MERCARI') AS cegs_abertas,
              (SELECT COUNT(*) ${NA_VITRINE} AND b.comunidade_id = c.id) AS avulsos,
              ${NA_EQUIPE("c.id", "?1")} AS na_equipe,
              EXISTS (SELECT 1 FROM comunidade_joiners j
                WHERE j.comunidade_id = c.id AND j.joiner_id = ?1) AS participa,
              EXISTS (SELECT 1 FROM comunidade_pedidos p WHERE p.comunidade_id = c.id
                AND p.joiner_id = ?1 AND p.status = 'PENDENTE') AS pendente
         FROM comunidades c JOIN users g ON g.id = c.gom_id
        WHERE g.status = 'ATIVO' ORDER BY c.nome COLLATE NOCASE, c.id LIMIT 500`,
    )
    .bind(user.id)
    .all<{
      id: string;
      nome: string;
      instagram: string | null;
      logo_key: string | null;
      trancada: number;
      responsavel: string | null;
      joiners: number;
      cegs_abertas: number;
      avulsos: number;
      na_equipe: number;
      participa: number;
      pendente: number;
    }>();
  return json(
    results.map((r): ComunidadeNoClub => ({
      id: r.id,
      nome: r.nome,
      instagram: r.instagram ?? undefined,
      logoUrl: urlDaLogo(r.logo_key),
      responsavel: r.responsavel ?? undefined,
      joiners: r.joiners,
      cegsAbertas: r.cegs_abertas,
      avulsos: r.avulsos,
      trancada: !!r.trancada,
      papel: r.na_equipe ? "EQUIPE" : r.participa ? "JOINER" : undefined,
      pendente: !!r.pendente,
    })),
  );
}

/**
 * Tira da fila os claims pendentes de quem deixa a comunidade (`comunidadeId` nulo: de todas, no
 * banimento). `texto` vai para o chat de cada sala: elas só recarregam a fila com uma mensagem do
 * sistema. Item sem mais ninguém na fila volta a ficar disponível.
 */
export function tirarDaFila(
  db: D1Database,
  d: { joinerId: string; comunidadeId: string | null; porId: string; texto: string },
): D1PreparedStatement[] {
  const agora = agoraIso();
  const DA_COMUNIDADE = `ceg_id IN (SELECT id FROM cegs WHERE ?2 IS NULL OR comunidade_id = ?2)`;
  const NA_FILA = `joiner_id = ?1 AND status = 'PENDENTE' AND ${DA_COMUNIDADE}`;
  return [
    db
      .prepare(
        `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
         SELECT 'cmsg_' || lower(hex(randomblob(16))), ceg_id, 'sistema', 'KNODORI', ?3, ?4, 'SISTEMA'
           FROM claims WHERE ${NA_FILA} GROUP BY ceg_id`,
      )
      .bind(d.joinerId, d.comunidadeId, d.texto, agora),
    db
      .prepare(
        `UPDATE claims SET status = 'REJEITADO', motivo = 'saiu da comunidade', decidido_em = ?3,
                decidido_por_id = ?4 WHERE ${NA_FILA}`,
      )
      .bind(d.joinerId, d.comunidadeId, agora, d.porId),
    db
      .prepare(
        `UPDATE ceg_items SET status = 'DISPONIVEL' WHERE status = 'RESERVADO' AND ${DA_COMUNIDADE}
            AND id IN (SELECT item_id FROM claims WHERE joiner_id = ?1)
            AND NOT EXISTS (SELECT 1 FROM claims k
                             WHERE k.item_id = ceg_items.id AND k.status = 'PENDENTE')`,
      )
      .bind(d.joinerId, d.comunidadeId),
  ];
}

/**
 * POST /api/club/comunidades/:id/sair: deixa de ser joiner. Os claims na fila são retirados; compras,
 * pagamentos, envios e a conversa continuam, e a comunidade segue aberta para consulta enquanto houver.
 */
async function sair(ctx: Ctx) {
  const { db, user, params } = ctx;
  const c = await db
    .prepare(`SELECT ${ALVO} FROM comunidades c WHERE c.id = ?1`)
    .bind(params["id"], user.id)
    .first<Alvo>();
  if (!c?.participa) throw naoEncontrado();
  if (c.na_equipe) {
    throw new ErroHttp(409, `sua conta é da equipe da ${c.nome}. saia da equipe primeiro.`);
  }
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM comunidade_joiners WHERE comunidade_id = ?1 AND joiner_id = ?2)
            AND NOT ${NA_EQUIPE("?1", "?2")}`,
      binds: [c.id, user.id],
    },
    `você já saiu da ${c.nome}.`,
    [
      ...tirarDaFila(db, {
        joinerId: user.id,
        comunidadeId: c.id,
        porId: user.id,
        texto: `${user.username} saiu da comunidade, e os claims na fila foram retirados`,
      }),
      db
        .prepare(`DELETE FROM comunidade_joiners WHERE joiner_id = ? AND comunidade_id = ?`)
        .bind(user.id, c.id),
      // As sessões abertas nela passam para outra comunidade em que a pessoa está
      db
        .prepare(`UPDATE sessoes SET comunidade_id = NULL WHERE user_id = ? AND comunidade_id = ?`)
        .bind(user.id, c.id),
      auditar(db, user, "COMUNIDADE", "saiu da comunidade", c.id, c.id),
      notificarEquipe(db, c.id, {
        tipo: "MODERACAO",
        titulo: "uma pessoa saiu da comunidade",
        mensagem: `${user.username} saiu da ${c.nome}. compras e pagamentos continuam registrados.`,
        link: "/membros",
      }),
    ],
  );
  return json({ ok: true });
}

const TrancaSchema = z.object({ trancada: z.boolean() });

/** PUT /api/comunidade/tranca: só quem é responsável abre ou tranca. */
async function trancar({ db, user, request }: Ctx) {
  const id = comunidadeDaDona(user);
  const { trancada } = await corpo(request, TrancaSchema);
  await db.batch([
    db
      .prepare(
        `UPDATE comunidades SET trancada = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
      )
      .bind(trancada ? 1 : 0, user.id, agoraIso(), id),
    auditar(
      db,
      user,
      "COMUNIDADE",
      trancada
        ? "trancou a comunidade: só entra com o código"
        : "abriu a comunidade para quem quiser entrar",
      id,
    ),
  ]);
  return json({ ok: true });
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

/** Passa a conta para a equipe, como admin. Quem era joiner ali continua com as compras. */
const entrarNaEquipe = (db: D1Database, contaId: string, comunidadeId: string, porId: string) => [
  db
    .prepare(
      `INSERT INTO comunidade_membros
         (id, comunidade_id, user_id, email, nome, username, papel, status, adicionado_por_id)
       SELECT ?, ?, id, email, nome, username, 'ADMIN', 'ATIVO', ? FROM users WHERE id = ?`,
    )
    .bind(novoId("mem"), comunidadeId, porId, contaId),
  db.prepare(`UPDATE users SET role = 'GOM' WHERE id = ?`).bind(contaId),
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
        // A conta pode ter entrado na equipe ou sido suspensa enquanto esperava
        sql: `EXISTS (SELECT 1 FROM comunidade_pedidos WHERE id = ?1 AND status = 'PENDENTE')
          ${
            aprovar
              ? `AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND role <> 'ADMIN' AND status = 'ATIVO')
                 AND NOT ${NA_EQUIPE("?3", "?2")}`
              : ""
          }`,
        binds: aprovar ? [p.id, p.joiner_id, comunidadeId] : [p.id],
      },
      "este pedido já foi respondido ou a conta não pode mais entrar.",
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
  rota("GET", "/api/club/comunidades", TODAS, comunidades),
  rota("POST", "/api/club/comunidades/:id/entrar", ["GOM", "JOINER"], entrar),
  rota("POST", "/api/club/comunidades/:id/sair", ["GOM", "JOINER"], sair),
  rota("PUT", "/api/comunidade/tranca", ["GOM"], trancar),
  rota("GET", "/api/entrada", ["GOM", "JOINER"], meus),
  rota("POST", "/api/entrada", ["GOM", "JOINER"], pedir),
  rota("DELETE", "/api/entrada/:id", ["GOM", "JOINER"], desistir),
  rota("GET", "/api/comunidade/pedidos", ["GOM"], pendentes),
  rota("POST", "/api/comunidade/pedidos/:id/aprovar", ["GOM"], decidir(true)),
  rota("POST", "/api/comunidade/pedidos/:id/recusar", ["GOM"], decidir(false)),
  rota("POST", "/api/comunidade/codigo", ["GOM"], novoCodigo),
];
