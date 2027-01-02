/** Frete e taxas da CEG (ou caixa mercari), cobrados por tipo de item. */

import { z } from "zod";
import { diaBrasilia, diaMes } from "../src/app/lib/atraso";
import {
  TIPOS_COBRANCA,
  parteDaJoiner,
  resumoPorTipo,
  type CobrancaCeg,
  type ItensPorTipo,
  type JoinerACobrar,
  type TipoCobranca,
  type ValoresPorTipo,
} from "../src/app/lib/cobranca-ceg";
import { cegDaEquipe, exigirTudoPago, tudoPago } from "./cegs";
import { auditar, autoria, brl, centavos, notificar, novoId, transacao } from "./comum";
import { comprovantesPorRef } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

/** Itens comprados na CEG ?1, por pessoa e tipo, com os da equipe. */
const COMPRADOS = `
  SELECT x.joiner_id, x.tipo, SUM(x.qtd) AS qtd FROM (
    SELECT cl.joiner_id, COALESCE(b.categoria, 'sem_categoria') AS tipo, 1 AS qtd
      FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id
      LEFT JOIN itens_banco b ON b.id = i.banco_id
     WHERE i.ceg_id = ?1 AND i.status = 'CONFIRMADO' AND i.abandonado = 0
    UNION ALL
    SELECT p.joiner_id, q.item_key, q.quantidade
      FROM pedidos_mercari p JOIN pedido_mercari_itens q ON q.pedido_id = p.id WHERE p.ceg_id = ?1
  ) x
  GROUP BY x.joiner_id, x.tipo HAVING SUM(x.qtd) > 0 ORDER BY x.joiner_id, x.tipo`;

async function comprados(db: D1Database, cegId: string) {
  const { results } = await db
    .prepare(
      `SELECT y.*, u.nome, u.username FROM (${COMPRADOS}) y JOIN users u ON u.id = y.joiner_id
        ORDER BY y.joiner_id, y.tipo`,
    )
    .bind(cegId)
    .all<{ joiner_id: string; tipo: TipoCobranca; qtd: number; nome: string; username: string }>();
  const joiners = new Map<string, JoinerACobrar>();
  for (const r of results) {
    const j = joiners.get(r.joiner_id) ?? {
      id: r.joiner_id,
      nome: r.nome,
      username: r.username,
      itens: {},
    };
    j.itens[r.tipo] = r.qtd;
    joiners.set(r.joiner_id, j);
  }
  return {
    joiners: [...joiners.values()],
    /** Os mesmos itens, para conferir se nada mudou na hora de gravar. */
    retrato: JSON.stringify(results.map((r) => `${r.joiner_id}|${r.tipo}|${r.qtd}`)),
  };
}

async function previa({ db, params, ...ctx }: Ctx) {
  const c = await cegDaEquipe({ db, params, ...ctx }, params["id"]);
  return json((await comprados(db, c.id)).joiners);
}

const reais = z.number().min(0).max(100_000);
const Schema = z.object({
  valores: z.partialRecord(
    z.enum(TIPOS_COBRANCA as unknown as [TipoCobranca, ...TipoCobranca[]]),
    z.object({ frete: reais, taxa: reais }),
  ),
  vence: z.iso.date("informe até quando pagar."),
});

async function cobrar(ctx: Ctx) {
  const { db, user, params, request } = ctx;
  const d = await corpo(request, Schema);
  if (d.vence < diaBrasilia()) throw new ErroHttp(400, "a data para pagar já passou.");
  const c = await cegDaEquipe(ctx, params["id"]);
  if (c.tipo === "CAIXA_MERCARI" && c.status === "ABERTA") {
    throw new ErroHttp(409, "feche a caixa antes de cobrar o frete e as taxas.");
  }
  if (!c.pagamentos_ok_em) {
    throw new ErroHttp(
      409,
      "confirme que todos os pagamentos foram realizados antes de cobrar o frete e as taxas.",
    );
  }
  await exigirTudoPago(db, c.id);
  const { joiners, retrato } = await comprados(db, c.id);
  const partes = joiners
    .map((j) => ({ ...j, ...parteDaJoiner(j.itens, d.valores) }))
    .filter((j) => j.frete + j.taxa > 0);
  if (partes.length === 0) {
    throw new ErroHttp(
      400,
      "informe o frete ou a taxa de um tipo de item que alguém tenha na CEG.",
    );
  }
  const montar = await mensagensDaEquipe(db, user);
  const id = novoId("cbc");
  const agora = agoraIso();
  const total = partes.reduce((t, j) => t + j.frete + j.taxa, 0);
  const emCentavos = Object.fromEntries(
    Object.entries(d.valores).map(([t, v]) => [
      t,
      { frete: centavos(v.frete), taxa: centavos(v.taxa) },
    ]),
  );
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?1 AND pagamentos_ok_em IS NOT NULL
                       AND (tipo <> 'CAIXA_MERCARI' OR status <> 'ABERTA'))
            AND ${tudoPago("?1")}
            AND NOT EXISTS (SELECT 1 FROM ceg_cobrancas WHERE ceg_id = ?1 AND data > ?3)
            AND (SELECT json_group_array(joiner_id || '|' || tipo || '|' || qtd) FROM (${COMPRADOS})) = ?2`,
      binds: [c.id, retrato, new Date(Date.now() - 20_000).toISOString()],
    },
    "os itens ou os pagamentos da CEG mudaram, ou uma cobrança acabou de sair. confira e tente de novo.",
    [
      db
        .prepare(
          `INSERT INTO ceg_cobrancas (id, ceg_id, valores, vence_em, data, por_id) VALUES (?,?,?,?,?,?)`,
        )
        .bind(id, c.id, JSON.stringify(emCentavos), d.vence, agora, user.id),
      db
        .prepare(
          `INSERT INTO ceg_cobranca_joiners (cobranca_id, joiner_id, itens, qtd_itens, frete_cents, taxa_cents)
           SELECT ?1, value ->> 'id', value ->> 'itens', value ->> 'qtd', value ->> 'frete', value ->> 'taxa'
             FROM json_each(?2)`,
        )
        .bind(
          id,
          JSON.stringify(
            partes.map((j) => ({
              id: j.id,
              itens: j.itens,
              qtd: Object.values(j.itens).reduce((t, q) => t + q, 0),
              frete: j.frete,
              taxa: j.taxa,
            })),
          ),
        ),
      // A parte de quem é responsável fica só no painel da CEG: é um pagamento para si
      ...partes
        .filter((j) => j.id !== user.gomId)
        .map((j) =>
          notificar(db, j.id, {
            comunidadeId: c.comunidade_id,
            tipo: "COBRANCA",
            titulo: "frete e taxas",
            mensagem: montar("caixa_cobranca", {
              caixa: c.nome,
              total: brl(j.frete + j.taxa),
              frete: brl(j.frete),
              taxas: brl(j.taxa),
              itens: resumoPorTipo(j.itens),
              prazo: diaMes(d.vence),
            }),
            link: "/financeiro",
          }),
        ),
      auditar(
        db,
        user,
        "COBRANCA",
        `cobrou frete e taxas da ${c.nome}: ${brl(total)} de ${partes.length} ${partes.length === 1 ? "pessoa" : "pessoas"}`,
        id,
      ),
    ],
  );
  return json({ id }, 201);
}

/** Cobrança da comunidade da GOM, com a CEG, ou 404. */
async function daEquipe({ db, user, params }: Ctx) {
  const r = await db
    .prepare(
      `SELECT b.id, c.nome FROM ceg_cobrancas b JOIN cegs c ON c.id = b.ceg_id
        WHERE b.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{ id: string; nome: string }>();
  if (!r) throw naoEncontrado();
  return r;
}

/** Desfaz uma cobrança lançada errada, enquanto ninguém pagou. */
async function cancelar(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await daEquipe(ctx);
  const montar = await mensagensDaEquipe(db, user);
  const { results } = await db
    .prepare(`SELECT joiner_id FROM ceg_cobranca_joiners WHERE cobranca_id = ?`)
    .bind(c.id)
    .all<{ joiner_id: string }>();
  await transacao(
    db,
    {
      sql: `NOT EXISTS (SELECT 1 FROM ceg_cobranca_joiners WHERE cobranca_id = ?1 AND pago_em IS NOT NULL
                          AND joiner_id <> ?2)
            AND NOT EXISTS (SELECT 1 FROM comprovantes WHERE contexto = 'COBRANCA_CAIXA' AND ref_id = ?1)`,
      binds: [c.id, user.gomId ?? ""],
    },
    "alguém já enviou o comprovante desta cobrança, então ela não pode ser cancelada.",
    [
      db
        .prepare(`DELETE FROM multas_atraso WHERE contexto = 'COBRANCA_CAIXA' AND ref_id = ?`)
        .bind(c.id),
      db.prepare(`DELETE FROM ceg_cobrancas WHERE id = ?`).bind(c.id),
      ...results
        .filter((j) => j.joiner_id !== user.gomId)
        .map((j) =>
          notificar(db, j.joiner_id, {
            comunidadeId: comunidadeDaSessao(user),
            tipo: "COBRANCA",
            titulo: "cobrança cancelada",
            mensagem: montar("caixa_cobranca_cancelada", { caixa: c.nome }),
            link: "/financeiro",
          }),
        ),
      auditar(db, user, "COBRANCA", `cancelou uma cobrança de frete e taxas da ${c.nome}`, c.id),
    ],
  );
  return json({ ok: true });
}

async function joinerDaCobranca({ db, params }: Ctx, cobrancaId: string) {
  const joiner = await db
    .prepare(
      `SELECT u.id, u.username FROM ceg_cobranca_joiners j JOIN users u ON u.id = j.joiner_id
        WHERE j.cobranca_id = ? AND j.joiner_id = ?`,
    )
    .bind(cobrancaId, params["joiner"])
    .first<{ id: string; username: string }>();
  if (!joiner) throw naoEncontrado();
  return joiner;
}

/**
 * A equipe confere o pagamento de uma pessoa. Exige um comprovante já anexado, menos na parte de quem é
 * responsável, que ela mesma marca.
 */
async function confirmar(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await daEquipe(ctx);
  const joiner = await joinerDaCobranca(ctx, c.id);
  const daDona = joiner.id === user.gomId;
  const semComprovante = daDona && user.id === joiner.id;
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_cobranca_joiners
              WHERE cobranca_id = ?1 AND joiner_id = ?2 AND pago_em IS NULL)
            AND (?3 OR EXISTS (SELECT 1 FROM comprovantes
              WHERE contexto = 'COBRANCA_CAIXA' AND ref_id = ?1 AND joiner_id = ?2))`,
      binds: [c.id, joiner.id, semComprovante ? 1 : 0],
    },
    "falta o comprovante, ou este pagamento já foi confirmado.",
    [
      db
        .prepare(
          `UPDATE ceg_cobranca_joiners SET pago_em = ?, confirmado_por_id = ?
            WHERE cobranca_id = ? AND joiner_id = ?`,
        )
        .bind(agoraIso(), user.id, c.id, joiner.id),
      auditar(
        db,
        user,
        "PAGAMENTO",
        `confirmou o frete e as taxas da ${c.nome} de ${joiner.username}`,
        c.id,
      ),
      ...(daDona
        ? []
        : [
            notificar(db, joiner.id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "PAGAMENTO_CONFIRMADO",
              titulo: "frete e taxas confirmados",
              mensagem: montar("caixa_paga", { caixa: c.nome }),
              link: "/financeiro",
            }),
          ]),
    ],
  );
  return json({ ok: true });
}

/** Desfaz a conferência: a dívida volta e o comprovante continua lá. */
async function desfazerPagamento(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await daEquipe(ctx);
  const joiner = await joinerDaCobranca(ctx, c.id);
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_cobranca_joiners
              WHERE cobranca_id = ? AND joiner_id = ? AND pago_em IS NOT NULL)`,
      binds: [c.id, joiner.id],
    },
    "este pagamento não está confirmado.",
    [
      db
        .prepare(
          `UPDATE ceg_cobranca_joiners SET pago_em = NULL, confirmado_por_id = NULL
            WHERE cobranca_id = ? AND joiner_id = ?`,
        )
        .bind(c.id, joiner.id),
      auditar(
        db,
        user,
        "PAGAMENTO",
        `desfez o pagamento do frete e das taxas da ${c.nome} de ${joiner.username}`,
        c.id,
      ),
      ...(joiner.id === user.gomId
        ? []
        : [
            notificar(db, joiner.id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "COBRANCA",
              titulo: "pagamento reaberto",
              mensagem: montar("caixa_pagamento_desfeito", { caixa: c.nome }),
              link: "/financeiro",
            }),
          ]),
    ],
  );
  return json({ ok: true });
}

/** Cobranças das CEGs visíveis, por CEG. `joinerId` limita à parte dela. */
export async function cobrancasPorCeg(
  db: D1Database,
  visiveis: { sql: string; binds: unknown[] },
  joinerId?: string,
): Promise<Map<string, CobrancaCeg[]>> {
  const daJoiner = joinerId ? "AND j.joiner_id = ?" : "";
  const binds = [...visiveis.binds, ...(joinerId ? [joinerId] : [])];
  const [linhas, comprovantes, atrasos] = await Promise.all([
    db
      .prepare(
        `SELECT b.*, p.nome AS p_nome, p.username AS p_username, j.joiner_id, j.itens, j.frete_cents,
                j.taxa_cents, j.pago_em, u.nome, u.username
           FROM ceg_cobrancas b JOIN ceg_cobranca_joiners j ON j.cobranca_id = b.id
           JOIN users u ON u.id = j.joiner_id LEFT JOIN users p ON p.id = b.por_id
          WHERE b.ceg_id IN (${visiveis.sql}) ${daJoiner} ORDER BY b.data DESC, u.nome`,
      )
      .bind(...binds)
      .all<{
        id: string;
        ceg_id: string;
        valores: string;
        vence_em: string | null;
        data: string;
        por_id: string | null;
        p_nome: string | null;
        p_username: string | null;
        joiner_id: string;
        itens: string;
        frete_cents: number;
        taxa_cents: number;
        pago_em: string | null;
        nome: string;
        username: string;
      }>(),
    comprovantesPorRef(
      db,
      "COBRANCA_CAIXA",
      {
        sql: `SELECT id FROM ceg_cobrancas WHERE ceg_id IN (${visiveis.sql})`,
        binds: visiveis.binds,
      },
      joinerId,
    ),
    db
      .prepare(
        `SELECT j.ref_id, j.joiner_id, j.valor_cents FROM vw_debitos j
          WHERE j.tipo = 'ATRASO' AND j.origem = 'CAIXA'
            AND j.ref_id IN (SELECT id FROM ceg_cobrancas WHERE ceg_id IN (${visiveis.sql})) ${daJoiner}`,
      )
      .bind(...binds)
      .all<{ ref_id: string; joiner_id: string; valor_cents: number }>(),
  ]);
  const atraso = new Map(
    atrasos.results.map((a) => [`${a.ref_id}|${a.joiner_id}`, a.valor_cents / 100]),
  );
  const cobrancas = new Map<string, CobrancaCeg>();
  const porCeg = new Map<string, CobrancaCeg[]>();
  for (const r of linhas.results) {
    let c = cobrancas.get(r.id);
    if (!c) {
      const valores = Object.entries(
        JSON.parse(r.valores) as Record<string, { frete: number; taxa: number }>,
      ).map(([t, v]) => [t, { frete: v.frete / 100, taxa: v.taxa / 100 }]);
      c = {
        id: r.id,
        valores: Object.fromEntries(valores) as ValoresPorTipo,
        vence: r.vence_em ?? undefined,
        joiners: [],
        data: r.data,
        por: autoria(r.por_id, r.p_nome, r.p_username, r.data),
      };
      cobrancas.set(r.id, c);
      porCeg.set(r.ceg_id, [...(porCeg.get(r.ceg_id) ?? []), c]);
    }
    const chave = `${r.id}|${r.joiner_id}`;
    c.joiners.push({
      joinerId: r.joiner_id,
      nome: r.nome,
      username: r.username,
      itens: JSON.parse(r.itens) as ItensPorTipo,
      frete: r.frete_cents / 100,
      taxa: r.taxa_cents / 100,
      atraso: atraso.get(chave),
      pago: !!r.pago_em,
      comprovantes: comprovantes.get(chave) ?? [],
    });
  }
  return porCeg;
}

export const rotasCobrancasCeg = [
  rota("GET", "/api/cegs/:id/cobrancas/previa", ["GOM"], previa),
  rota("POST", "/api/cegs/:id/cobrancas", ["GOM"], cobrar),
  rota("DELETE", "/api/ceg-cobrancas/:id", ["GOM"], cancelar),
  rota("POST", "/api/ceg-cobrancas/:id/:joiner/pago", ["GOM"], confirmar),
  rota("DELETE", "/api/ceg-cobrancas/:id/:joiner/pago", ["GOM"], desfazerPagamento),
];
