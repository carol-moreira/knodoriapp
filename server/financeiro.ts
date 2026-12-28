/** Devedores, cobranças e totais da GOM; extrato da joiner. Tudo somado dos registros. */

import { z } from "zod";
import type {
  CompraExtrato,
  Debito,
  Devedor,
  Extrato,
  FreteExtrato,
  ResumoGom,
  TipoDebito,
} from "../src/app/lib/financeiro-types";
import { auditar, autoria, avatarSql, brl, notificar, novoId, transacao } from "./comum";
import { exigirJoiner, itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

interface DebitoRow {
  id: string;
  joiner_id: string;
  tipo: TipoDebito;
  origem: string;
  descricao: string | null;
  itens: string | null;
  valor_cents: number;
  desde: string;
}

const DEBITOS = `SELECT d.id, d.joiner_id, d.tipo, d.origem, d.descricao, d.valor_cents, d.desde,
  CASE WHEN d.origem = 'MERCARI' THEN ${itensJson("d.ref_id")} END AS itens FROM vw_debitos d`;

const paraDebito = (r: DebitoRow): Debito => ({
  id: r.id,
  tipo: r.tipo,
  descricao: r.descricao ?? `${resumoDosItens(r.itens)} (pedido mercari)`,
  valor: r.valor_cents / 100,
  desde: r.desde,
});

async function devedores({ db, user }: Ctx) {
  const id = comunidadeDaSessao(user);
  const [debitos, joiners, cobrancas] = await Promise.all([
    db.prepare(`${DEBITOS} WHERE d.comunidade_id = ? ORDER BY d.desde`).bind(id).all<DebitoRow>(),
    db
      .prepare(
        `SELECT u.id, u.nome, u.username, u.telefone, ${avatarSql("u")} AS avatar FROM users u
          WHERE u.id IN (SELECT joiner_id FROM vw_debitos WHERE comunidade_id = ?)`,
      )
      .bind(id)
      .all<{
        id: string;
        nome: string;
        username: string;
        telefone: string | null;
        avatar: string | null;
      }>(),
    db
      .prepare(
        `SELECT c.id, c.joiner_id, c.valor_cents, MAX(c.data) AS data, c.por_id, u.nome, u.username
           FROM cobrancas c LEFT JOIN users u ON u.id = c.por_id
          WHERE c.comunidade_id = ? GROUP BY c.joiner_id`,
      )
      .bind(id)
      .all<{
        id: string;
        joiner_id: string;
        valor_cents: number;
        data: string;
        por_id: string | null;
        nome: string | null;
        username: string | null;
      }>(),
  ]);
  const porJoiner = new Map<string, Debito[]>();
  for (const d of debitos.results) {
    porJoiner.set(d.joiner_id, [...(porJoiner.get(d.joiner_id) ?? []), paraDebito(d)]);
  }
  const ultima = new Map(cobrancas.results.map((c) => [c.joiner_id, c]));
  return json(
    joiners.results
      .map((j): Devedor => {
        const lista = porJoiner.get(j.id) ?? [];
        const c = ultima.get(j.id);
        return {
          joinerId: j.id,
          nome: j.nome,
          username: j.username,
          avatarUrl: j.avatar ?? undefined,
          telefone: j.telefone ?? undefined,
          debitos: lista,
          total: lista.reduce((t, d) => t + Math.round(d.valor * 100), 0) / 100,
          ultimaCobranca: c && {
            id: c.id,
            valor: c.valor_cents / 100,
            data: c.data,
            por: autoria(c.por_id, c.nome, c.username, c.data),
          },
        };
      })
      .sort((a, b) => b.total - a.total),
  );
}

const CobrancaSchema = z.object({
  joinerId: z.string().max(100),
  debitoIds: z.array(z.string().max(150)).min(1, "escolha o que cobrar.").max(200),
  mensagem: z.string().trim().min(1, "escreva a mensagem.").max(3000),
});

/** O envio pelo WhatsApp é feito pela própria GOM; aqui a cobrança é registrada e avisada no app. */
async function cobrar({ db, user, request }: Ctx) {
  const d = await corpo(request, CobrancaSchema);
  const comunidadeId = comunidadeDaSessao(user);
  const ids = [...new Set(d.debitoIds)];
  const { results } = await db
    .prepare(
      `${DEBITOS} WHERE d.comunidade_id = ? AND d.joiner_id = ?
         AND d.id IN (SELECT value FROM json_each(?)) ORDER BY d.desde`,
    )
    .bind(comunidadeId, d.joinerId, JSON.stringify(ids))
    .all<DebitoRow>();
  // Quem saiu da comunidade ainda pode ter dívida nela; sem dívida, precisa ser participante
  if (results.length === 0) await exigirJoiner(db, d.joinerId, comunidadeId);
  if (results.length !== ids.length) {
    throw new ErroHttp(409, "algum desses pagamentos já foi confirmado. confira a lista de novo.");
  }
  const total = results.reduce((t, r) => t + r.valor_cents, 0);
  const lista = results.map((r) => paraDebito(r).descricao).join(", ");
  const joiner = await db
    .prepare(`SELECT username FROM users WHERE id = ?`)
    .bind(d.joinerId)
    .first<{ username: string }>();
  const id = novoId("cob");
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `NOT EXISTS (SELECT 1 FROM cobrancas WHERE comunidade_id = ? AND joiner_id = ? AND data > ?)`,
      binds: [comunidadeId, d.joinerId, new Date(Date.now() - 60_000).toISOString()],
    },
    "você acabou de cobrar esta joiner. espere um minuto.",
    [
      db
        .prepare(
          `INSERT INTO cobrancas (id, comunidade_id, joiner_id, valor_cents, mensagem, data, por_id)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .bind(id, comunidadeId, d.joinerId, total, d.mensagem, agora, user.id),
      db
        .prepare(
          `INSERT INTO cobranca_debitos (cobranca_id, debito_id) SELECT ?, value FROM json_each(?)`,
        )
        .bind(id, JSON.stringify(ids)),
      auditar(db, user, "COBRANCA", `cobrou ${joiner?.username}: ${brl(total)} (${lista})`, id),
      notificar(db, d.joinerId, {
        tipo: "COBRANCA",
        titulo: "pagamento pendente 💸",
        mensagem: `${user.username} enviou uma cobrança de ${brl(total)}: ${lista}.`,
        link: "/extrato",
      }),
    ],
  );
  return json({ id, valor: total / 100 }, 201);
}

async function resumo({ db, user }: Ctx) {
  const r = (await db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(valor_cents), 0) FROM vw_compras WHERE comunidade_id = ?1 AND pago) AS itens,
        (SELECT COALESCE(SUM(j.valor_cents), 0) FROM caixa_cobranca_joiners j
           JOIN cegs c ON c.id = j.ceg_id WHERE c.comunidade_id = ?1 AND j.pago_em IS NOT NULL)
        + (SELECT COALESCE(SUM(frete_cents), 0) FROM envios e
            WHERE e.comunidade_id = ?1 AND ${FRETE_NACIONAL_PAGO}) AS fretes,
        (SELECT COALESCE(SUM(valor_cents), 0) FROM vw_debitos
          WHERE comunidade_id = ?1 AND tipo = 'ITEM') AS deve_itens,
        (SELECT COALESCE(SUM(valor_cents), 0) FROM vw_debitos
          WHERE comunidade_id = ?1 AND tipo <> 'ITEM') AS deve_fretes,
        (SELECT COUNT(*) FROM cegs WHERE comunidade_id = ?1 AND status = 'ABERTA') AS abertas`,
    )
    .bind(comunidadeDaSessao(user))
    .first<{
      itens: number;
      fretes: number;
      deve_itens: number;
      deve_fretes: number;
      abertas: number;
    }>())!;
  return json({
    recebidoItens: r.itens / 100,
    recebidoFretes: r.fretes / 100,
    aReceberItens: r.deve_itens / 100,
    aReceberFretes: r.deve_fretes / 100,
    cegsAbertas: r.abertas,
  } satisfies ResumoGom);
}

/** Frete do envio (alias `e`) já conferido pela GOM, mesmo que ele esteja parado numa pendência. */
const FRETE_NACIONAL_PAGO = `e.frete_cents > 0 AND
  CASE e.status WHEN 'AGUARDANDO' THEN e.etapa_antes_de_aguardar ELSE e.status END
  IN ('FRETE_PAGO','A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')`;

async function extrato({ db, user }: Ctx) {
  const [compras, pendencias, fretes] = await Promise.all([
    db
      .prepare(
        `SELECT v.id, v.descricao, v.valor_cents, v.data, v.forma_pagamento, v.parcelas,
                CASE WHEN v.origem = 'MERCARI' THEN ${itensJson("v.id")} END AS itens,
                g.username AS gom, e.rastreio,
                COALESCE(e.status IN ('ENTREGUE','FEEDBACK_FEITO'), 0) AS entregue
           FROM vw_compras v JOIN comunidades m ON m.id = v.comunidade_id
           JOIN users g ON g.id = m.gom_id
           LEFT JOIN envio_itens i ON i.origem = v.origem AND i.ref_id = v.id
           LEFT JOIN envios e ON e.id = i.envio_id
          WHERE v.joiner_id = ? AND v.pago ORDER BY v.data DESC LIMIT 1000`,
      )
      .bind(user.id)
      .all<{
        id: string;
        descricao: string | null;
        itens: string | null;
        valor_cents: number;
        data: string;
        forma_pagamento: "pix" | "cartao";
        parcelas: number;
        gom: string;
        rastreio: string | null;
        entregue: number;
      }>(),
    db.prepare(`${DEBITOS} WHERE d.joiner_id = ? ORDER BY d.desde`).bind(user.id).all<DebitoRow>(),
    db
      .prepare(
        `SELECT 'caixa:' || c.id AS id, 'frete internacional + taxas · ' || c.nome AS descricao,
                j.valor_cents, b.data, j.pago_em IS NOT NULL AS pago
           FROM caixa_cobranca_joiners j JOIN caixa_cobrancas b ON b.ceg_id = j.ceg_id
           JOIN cegs c ON c.id = j.ceg_id WHERE j.joiner_id = ?1
         UNION ALL
         SELECT 'envio:' || e.id, 'frete nacional · ' || e.modalidade, e.frete_cents, e.criado_em,
                ${FRETE_NACIONAL_PAGO}
           FROM envios e WHERE e.joiner_id = ?1 AND e.frete_cents > 0
         ORDER BY data DESC`,
      )
      .bind(user.id)
      .all<{ id: string; descricao: string; valor_cents: number; data: string; pago: number }>(),
  ]);
  return json({
    compras: compras.results.map((r): CompraExtrato => ({
      id: r.id,
      descricao: r.descricao ?? resumoDosItens(r.itens),
      valor: r.valor_cents / 100,
      data: r.data,
      formaPagamento: r.forma_pagamento,
      parcelas: r.parcelas,
      gomUsername: r.gom,
      rastreio: r.rastreio ?? undefined,
      entregue: !!r.entregue,
    })),
    pendencias: pendencias.results.map(paraDebito),
    fretes: fretes.results.map((r): FreteExtrato => ({
      id: r.id,
      descricao: r.descricao,
      valor: r.valor_cents / 100,
      data: r.data,
      pago: !!r.pago,
    })),
  } satisfies Extrato);
}

export const rotasFinanceiro = [
  rota("GET", "/api/devedores", ["GOM"], devedores),
  rota("POST", "/api/cobrancas", ["GOM"], cobrar),
  rota("GET", "/api/financeiro", ["GOM"], resumo),
  rota("GET", "/api/extrato", ["JOINER"], extrato),
];
