/** Pedidos Mercari e o ciclo das caixas: preço, etapas, proofs, cobrança de frete e liberação. */

import { z } from "zod";
import {
  MERCARI_STATUS_META,
  etapaMercari,
  type MercariStatus,
  type SolicitacaoGOM,
} from "../src/app/lib/gom-types";
import { comandoCriarCeg, cegDaEquipe, notificarJoinersDaCeg } from "./cegs";
import { comArquivos, comprovantesPorRef, lerArquivos, servirArquivo } from "./comprovantes";
import {
  auditar,
  autoria,
  brl,
  centavos,
  notificar,
  notificarEquipe,
  novoId,
  transacao,
} from "./comum";
import { comunidadeDaJoiner, itensJson, resumoDosItens, taxasDaComunidade } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { calcularPreco } from "./pricing-engine";
import { mensagensDaEquipe, type Montar } from "./mensagens-prontas";
import { comunidadeAtiva, comunidadeDaSessao, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;

/** Pedidos que a sessão pode ver. */
const visiveis = ({ user }: Ctx): { sql: string; binds: unknown[] } =>
  user.role === "GOM"
    ? {
        sql: `SELECT id FROM pedidos_mercari WHERE comunidade_id = ?`,
        binds: [comunidadeDaSessao(user)],
      }
    : {
        sql: `SELECT id FROM pedidos_mercari WHERE joiner_id = ? AND comunidade_id = ?`,
        binds: [user.id, comunidadeAtiva(user)],
      };

interface PedidoRow {
  id: string;
  comunidade_id: string;
  joiner_id: string;
  j_nome: string;
  j_username: string;
  link_mercari: string;
  valor_jpy: number;
  valor_brl_cents: number;
  forma_pagamento: "pix" | "cartao";
  parcelas: number;
  status: MercariStatus;
  data_solicitacao: string;
  rastreio: string | null;
  ceg_id: string | null;
  ceg_nome: string | null;
  itens: string | null;
  atualizado_por_id: string | null;
  atualizado_em: string | null;
  a_nome: string | null;
  a_username: string | null;
  gom_username: string;
}

async function listar(ctx: Ctx) {
  const { db, user } = ctx;
  const v = visiveis(ctx);
  const [pedidos, proofs, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, j.nome AS j_nome, j.username AS j_username, c.nome AS ceg_nome,
                ${itensJson("p.id")} AS itens, a.nome AS a_nome, a.username AS a_username,
                g.username AS gom_username
           FROM pedidos_mercari p JOIN users j ON j.id = p.joiner_id
           JOIN comunidades m ON m.id = p.comunidade_id JOIN users g ON g.id = m.gom_id
           LEFT JOIN cegs c ON c.id = p.ceg_id LEFT JOIN users a ON a.id = p.atualizado_por_id
          WHERE p.id IN (${v.sql}) ORDER BY p.data_solicitacao DESC LIMIT 1000`,
      )
      .bind(...v.binds)
      .all<PedidoRow>(),
    db
      .prepare(
        `SELECT id, pedido_id FROM pedido_mercari_proofs WHERE pedido_id IN (${v.sql})
          ORDER BY ordem`,
      )
      .bind(...v.binds)
      .all<{ id: string; pedido_id: string }>(),
    comprovantesPorRef(db, "PEDIDO_MERCARI", v, user.role === "JOINER" ? user.id : undefined),
  ]);
  const proofsDe = new Map<string, string[]>();
  for (const p of proofs.results) {
    proofsDe.set(p.pedido_id, [...(proofsDe.get(p.pedido_id) ?? []), `/api/proofs/${p.id}`]);
  }
  return json(
    pedidos.results.map((r): SolicitacaoGOM => ({
      id: r.id,
      joinerId: r.joiner_id,
      joinerNome: r.j_nome,
      joinerUsername: r.j_username,
      gomUsername: r.gom_username,
      comunidadeId: r.comunidade_id,
      linkMercari: r.link_mercari,
      itens: JSON.parse(r.itens ?? "{}") as Record<string, number>,
      valorJpy: r.valor_jpy,
      valorBrl: r.valor_brl_cents / 100,
      formaPagamento: r.forma_pagamento,
      parcelas: r.parcelas,
      status: r.status,
      dataSolicitacao: r.data_solicitacao,
      rastreio: r.rastreio ?? undefined,
      cegId: r.ceg_id ?? undefined,
      cegNome: r.ceg_nome ?? undefined,
      proofs: proofsDe.get(r.id),
      comprovantes: comprovantes.get(r.id),
      atualizadoPor: autoria(r.atualizado_por_id, r.a_nome, r.a_username, r.atualizado_em),
    })),
  );
}

const qtd = z.number().int().min(0).max(99);
const PedidoSchema = z
  .object({
    linkMercari: z
      .string()
      .trim()
      .max(500, "link longo demais.")
      .refine((v) => {
        try {
          const u = new URL(v);
          return u.protocol === "https:" && /(^|\.)mercari\.(com|jp)$/.test(u.hostname);
        } catch {
          return false;
        }
      }, "cole o link do anúncio no mercari (https://jp.mercari.com/item/…)."),
    valorJpy: z.number().int().positive("informe o valor em iene.").max(9_999_999),
    itens: z
      .object({
        photocard: qtd,
        postcard: qtd,
        adesivo: qtd,
        pequeno: qtd,
        pelucia_pequena: qtd,
        album: qtd,
        grande: qtd,
      })
      .partial()
      .strict()
      .refine((i) => Object.values(i).some((q) => q > 0), "informe os itens do anúncio."),
    formaPagamento: z.enum(["pix", "cartao"]),
    parcelas: z.number().int().min(1).max(7),
  })
  .refine((p) => p.formaPagamento === "cartao" || p.parcelas === 1, "pix é à vista.");

/** O preço é calculado aqui, com as taxas da comunidade: o valor da tela não é aceito. */
async function criar({ db, user, request }: Ctx) {
  const d = await corpo(request, PedidoSchema);
  const comunidadeId = await comunidadeDaJoiner(db, user);
  if (!comunidadeId) {
    throw new ErroHttp(
      409,
      user.comunidadeId
        ? "você não participa mais desta comunidade."
        : "você ainda não participa de nenhuma comunidade.",
    );
  }
  const preco = calcularPreco(
    { valorJpy: d.valorJpy, itens: d.itens },
    await taxasDaComunidade(db, comunidadeId),
  );
  const opcao = preco.installments.find(
    (o) => o.formaPagamento === d.formaPagamento && o.parcelas === d.parcelas,
  );
  if (!opcao) throw new ErroHttp(400, "parcelamento indisponível.");
  const id = novoId("req");
  const agora = agoraIso();
  const itens = Object.entries(d.itens).filter(([, q]) => q > 0);
  const resumo = resumoDosItens(JSON.stringify(Object.fromEntries(itens)));
  await db.batch([
    db
      .prepare(
        `INSERT INTO pedidos_mercari (id, comunidade_id, joiner_id, link_mercari, valor_jpy,
           valor_brl_cents, forma_pagamento, parcelas, data_solicitacao, atualizado_por_id,
           atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        id,
        comunidadeId,
        user.id,
        d.linkMercari,
        d.valorJpy,
        opcao.totalCents,
        d.formaPagamento,
        d.parcelas,
        agora,
        user.id,
        agora,
      ),
    ...itens.map(([k, q]) =>
      db
        .prepare(
          `INSERT INTO pedido_mercari_itens (pedido_id, item_key, quantidade) VALUES (?,?,?)`,
        )
        .bind(id, k, q),
    ),
    auditar(
      db,
      user,
      "PEDIDO",
      `enviou um pedido mercari: ${resumo} (${brl(opcao.totalCents)})`,
      id,
      comunidadeId,
    ),
    notificarEquipe(db, comunidadeId, {
      tipo: "PEDIDO_NOVO",
      titulo: "novo pedido mercari",
      mensagem: `${user.username} enviou ${resumo} (${brl(opcao.totalCents)}) para a fila.`,
      link: "/fila",
    }),
  ]);
  return json({ id, valorBrl: opcao.totalCents / 100 }, 201);
}

async function pedidoDaEquipe({ db, user, params }: Ctx) {
  const row = await db
    .prepare(
      `SELECT p.id, p.comunidade_id, p.joiner_id, p.status, p.ceg_id, p.valor_brl_cents,
              j.username AS j_username, c.nome AS ceg_nome, ${itensJson("p.id")} AS itens
         FROM pedidos_mercari p JOIN users j ON j.id = p.joiner_id LEFT JOIN cegs c ON c.id = p.ceg_id
        WHERE p.id = ? AND p.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<
      Pick<
        PedidoRow,
        | "id"
        | "comunidade_id"
        | "joiner_id"
        | "status"
        | "ceg_id"
        | "valor_brl_cents"
        | "j_username"
        | "ceg_nome"
        | "itens"
      >
    >();
  if (!row) throw naoEncontrado();
  return { ...row, resumo: resumoDosItens(row.itens) };
}

const antesDePagar = (s: MercariStatus) => etapaMercari(s) < etapaMercari("PAGO");

/** O pedido não mudou desde a leitura e, se vai passar por "pago", tem comprovante. */
const condicaoPedido = (id: string, status: MercariStatus, exigeComprovante: boolean) => ({
  sql: `EXISTS (SELECT 1 FROM pedidos_mercari WHERE id = ?1 AND status = ?2)
        ${exigeComprovante ? "AND EXISTS (SELECT 1 FROM comprovantes WHERE contexto = 'PEDIDO_MERCARI' AND ref_id = ?1)" : ""}`,
  binds: [id, status],
});

const avisoPagamento = (
  db: D1Database,
  montar: Montar,
  p: { joiner_id: string; comunidade_id: string; valor_brl_cents: number; resumo: string },
  comunicado?: string,
) =>
  notificar(db, p.joiner_id, {
    comunidadeId: p.comunidade_id,
    tipo: "PAGAMENTO_CONFIRMADO",
    titulo: "pagamento confirmado",
    mensagem:
      comunicado ?? montar("pagamento_pedido", { itens: p.resumo, valor: brl(p.valor_brl_cents) }),
    link: "/compras",
  });

const StatusSchema = z.object({
  status: z.enum(["PENDENTE", "AGUARDANDO_PAGAMENTO", "PAGO", "PEDIDO_FEITO", "NA_WAREHOUSE"]),
  /** Comunicado da GOM: substitui o texto do aviso de pagamento confirmado. */
  mensagem: z.string().trim().min(1).max(2000).optional(),
});

/** Etapas alteradas pedido a pedido. "compra confirmada" e as da caixa têm rotas próprias. */
async function mudarStatus(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { status, mensagem } = await corpo(request, StatusSchema);
  const p = await pedidoDaEquipe(ctx);
  if (p.status === status) return json({ ok: true });
  if (etapaMercari(p.status) > etapaMercari("NA_WAREHOUSE")) {
    throw new ErroHttp(409, "este pedido segue as etapas da caixa.");
  }
  if (p.ceg_id && etapaMercari(status) < etapaMercari("COMPRADO")) {
    throw new ErroHttp(409, "a compra já foi confirmada: o pedido não volta para antes disso.");
  }
  if (status === "NA_WAREHOUSE" && !p.ceg_id) {
    throw new ErroHttp(409, "confirme a compra antes de marcar a chegada na warehouse.");
  }
  const pagou = antesDePagar(p.status) && !antesDePagar(status);
  const avancou = etapaMercari(status) > etapaMercari(p.status);
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    condicaoPedido(p.id, p.status, pagou),
    pagou
      ? "anexe o comprovante do pagamento antes de marcar como pago."
      : "o pedido mudou enquanto você editava. confira e tente de novo.",
    [
      db
        .prepare(
          `UPDATE pedidos_mercari SET status = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(status, user.id, agoraIso(), p.id),
      auditar(
        db,
        user,
        "PEDIDO",
        `mudou o pedido de ${p.j_username} (${p.resumo}) para “${MERCARI_STATUS_META[status].label}”`,
        p.id,
      ),
      ...(pagou ? [avisoPagamento(db, montar, p, mensagem)] : []),
      ...(avancou && status === "PEDIDO_FEITO"
        ? [
            notificar(db, p.joiner_id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "PEDIDO_STATUS",
              titulo: "pedido feito",
              mensagem: montar("pedido_feito", { itens: p.resumo }),
              link: "/compras",
            }),
          ]
        : []),
      ...(avancou && status === "NA_WAREHOUSE"
        ? [
            notificar(db, p.joiner_id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "PEDIDO_STATUS",
              titulo: "chegou na warehouse",
              mensagem: montar("na_warehouse", { itens: p.resumo, caixa: p.ceg_nome ?? "caixa" }),
              link: "/compras",
            }),
          ]
        : []),
    ],
  );
  return json({ ok: true });
}

const MAX_PROOFS = 10;

/** Multipart: `cegId` (caixa aberta ou "NOVA") + imagens de proof em `arquivo`. */
async function confirmarCompra(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const p = await pedidoDaEquipe(ctx);
  if (p.ceg_id) throw new ErroHttp(409, "a compra deste pedido já foi confirmada.");
  const { arquivos, campos } = await lerArquivos(request, { max: MAX_PROOFS, soImagens: true });
  if (arquivos.length === 0) throw new ErroHttp(400, "anexe ao menos uma imagem de proof.");

  let caixa: { id: string; nome: string };
  let nova: D1PreparedStatement[] = [];
  // Condição da caixa: aberta, ou (nova) ninguém abriu outra enquanto isso
  let condicaoCaixa: { sql: string; bind: unknown };
  if (campos["cegId"] === "NOVA") {
    const { n } = (await db
      .prepare(`SELECT COUNT(*) AS n FROM cegs WHERE comunidade_id = ? AND tipo = 'CAIXA_MERCARI'`)
      .bind(p.comunidade_id)
      .first<{ n: number }>())!;
    caixa = { id: novoId("ceg"), nome: `caixa mercari ${n + 1}` };
    condicaoCaixa = {
      sql: `(SELECT COUNT(*) FROM cegs WHERE tipo = 'CAIXA_MERCARI' AND comunidade_id =
              (SELECT comunidade_id FROM pedidos_mercari WHERE id = ?1)) = ?3`,
      bind: n,
    };
    nova = [
      comandoCriarCeg(db, user, {
        ...caixa,
        comunidadeId: p.comunidade_id,
        tipo: "CAIXA_MERCARI",
        origem: "INTER",
        pais: "JP",
        prazo: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
        status: "ABERTA",
      }),
    ];
  } else {
    const c = await cegDaEquipe(ctx, campos["cegId"] ?? "");
    if (c.tipo !== "CAIXA_MERCARI") throw naoEncontrado();
    caixa = c;
    condicaoCaixa = {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?3 AND status = 'ABERTA')`,
      bind: c.id,
    };
  }

  const pagou = antesDePagar(p.status);
  const base = condicaoPedido(p.id, p.status, pagou);
  const montar = await mensagensDaEquipe(db, user);
  const proofs = arquivos.map((arquivo) => {
    const id = novoId("prf");
    return { id, chave: `proofs/${p.comunidade_id}/${id}`, arquivo };
  });
  await comArquivos(env, proofs, () =>
    transacao(
      db,
      {
        sql: `${base.sql} AND ${condicaoCaixa.sql}`,
        binds: [...base.binds, condicaoCaixa.bind],
      },
      pagou
        ? "falta o comprovante do pagamento, ou a caixa não está mais aberta."
        : "o pedido ou a caixa mudou enquanto você confirmava. confira e tente de novo.",
      [
        ...nova,
        db
          .prepare(
            `UPDATE pedidos_mercari SET status = 'COMPRADO', ceg_id = ?, atualizado_por_id = ?,
                    atualizado_em = ? WHERE id = ?`,
          )
          .bind(caixa.id, user.id, agoraIso(), p.id),
        ...proofs.map((f, ordem) =>
          db
            .prepare(
              `INSERT INTO pedido_mercari_proofs (id, pedido_id, r2_key, ordem, por_id)
               VALUES (?,?,?,?,?)`,
            )
            .bind(f.id, p.id, f.chave, ordem, user.id),
        ),
        auditar(
          db,
          user,
          "PEDIDO",
          `confirmou a compra de ${p.j_username} (${p.resumo}) e colocou na ${caixa.nome}`,
          p.id,
        ),
        ...(pagou ? [avisoPagamento(db, montar, p)] : []),
        notificar(db, p.joiner_id, {
          comunidadeId: comunidadeDaSessao(user),
          tipo: "PEDIDO_STATUS",
          titulo: "compra confirmada",
          mensagem: montar("compra_confirmada", { itens: p.resumo, caixa: caixa.nome }),
          link: "/compras",
        }),
      ],
    ),
  );
  return json({ ok: true });
}

/** Imagem do proof: só a dona do pedido e a equipe da comunidade. */
async function verProof(ctx: Ctx) {
  const v = visiveis(ctx);
  const row = await ctx.db
    .prepare(`SELECT r2_key FROM pedido_mercari_proofs WHERE id = ? AND pedido_id IN (${v.sql})`)
    .bind(ctx.params["id"], ...v.binds)
    .first<{ r2_key: string }>();
  if (!row) throw naoEncontrado();
  return servirArquivo(ctx.env, row.r2_key, { nome: "proof" });
}

// ── Caixas mercari ──────────────────────────────────────────────────────────

async function caixaDaEquipe(ctx: Ctx) {
  const c = await cegDaEquipe(ctx, ctx.params["id"]);
  if (c.tipo !== "CAIXA_MERCARI") throw naoEncontrado();
  return c;
}

/** Muda a caixa e todos os pedidos dela de uma vez. */
const moverCaixa = (
  { db, user }: Ctx,
  cegId: string,
  statusCeg: "TRANSITO_BR" | "CHEGOU_BR" | "FINALIZADA",
  statusPedidos: "CAIXA_FECHADA" | "CHEGOU_GOM" | "ENVIO_LIBERADO",
) => {
  const agora = agoraIso();
  return [
    db
      .prepare(
        `UPDATE pedidos_mercari SET status = ?, atualizado_por_id = ?, atualizado_em = ? WHERE ceg_id = ?`,
      )
      .bind(statusPedidos, user.id, agora, cegId),
    db
      .prepare(`UPDATE cegs SET status = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`)
      .bind(statusCeg, user.id, agora, cegId),
  ];
};

async function fechar(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await caixaDaEquipe(ctx);
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?1 AND status = 'ABERTA')
            AND EXISTS (SELECT 1 FROM pedidos_mercari WHERE ceg_id = ?1)
            AND NOT EXISTS (SELECT 1 FROM pedidos_mercari WHERE ceg_id = ?1 AND status <> 'NA_WAREHOUSE')`,
      binds: [c.id],
    },
    "para fechar, a caixa precisa estar aberta e com todos os pedidos na warehouse.",
    [
      ...moverCaixa(ctx, c.id, "TRANSITO_BR", "CAIXA_FECHADA"),
      auditar(db, user, "CAIXA", `fechou a ${c.nome}`, c.id),
      notificarJoinersDaCeg(db, c.id, {
        tipo: "CEG_STATUS",
        titulo: `${c.nome} fechada`,
        mensagem: montar("caixa_fechada", { caixa: c.nome }),
        link: "/cegs",
      }),
    ],
  );
  return json({ ok: true });
}

const CobrancaSchema = z
  .object({
    freteTotal: z.number().min(0).max(1_000_000),
    taxaPorJoiner: z.number().min(0).max(1_000_000),
  })
  .refine((c) => c.freteTotal > 0 || c.taxaPorJoiner > 0, "informe o frete ou a taxa.");

/** Rateia o frete igualmente (os centavos que sobram vão para as primeiras) e soma a taxa. */
async function cobrar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const d = await corpo(request, CobrancaSchema);
  const c = await caixaDaEquipe(ctx);
  const JOINERS = `SELECT DISTINCT joiner_id FROM pedidos_mercari WHERE ceg_id = ?1 ORDER BY joiner_id`;
  const joiners = (await db.prepare(JOINERS).bind(c.id).all<{ joiner_id: string }>()).results.map(
    (r) => r.joiner_id,
  );
  if (joiners.length === 0) throw new ErroHttp(409, "a caixa não tem pedidos.");
  const frete = centavos(d.freteTotal);
  const taxa = centavos(d.taxaPorJoiner);
  const parte = Math.floor(frete / joiners.length);
  const sobra = frete % joiners.length;
  const montar = await mensagensDaEquipe(db, user);
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?1 AND status = 'TRANSITO_BR')
            AND NOT EXISTS (SELECT 1 FROM caixa_cobrancas WHERE ceg_id = ?1)
            AND (SELECT json_group_array(joiner_id) FROM (${JOINERS})) = ?2`,
      binds: [c.id, JSON.stringify(joiners)],
    },
    "a cobrança sai uma vez, com a caixa fechada e ainda em trânsito.",
    [
      db
        .prepare(
          `INSERT INTO caixa_cobrancas (ceg_id, frete_total_cents, taxa_por_joiner_cents, data, por_id)
           VALUES (?,?,?,?,?)`,
        )
        .bind(c.id, frete, taxa, agora, user.id),
      ...joiners.flatMap((joinerId, i) => {
        const doFrete = parte + (i < sobra ? 1 : 0);
        return [
          db
            .prepare(
              `INSERT INTO caixa_cobranca_joiners (ceg_id, joiner_id, valor_cents) VALUES (?,?,?)`,
            )
            .bind(c.id, joinerId, doFrete + taxa),
          notificar(db, joinerId, {
            comunidadeId: comunidadeDaSessao(user),
            tipo: "COBRANCA",
            titulo: "frete e taxas da caixa",
            mensagem: montar("caixa_cobranca", {
              caixa: c.nome,
              total: brl(doFrete + taxa),
              frete: brl(doFrete),
              taxas: brl(taxa),
            }),
            link: "/compras",
          }),
        ];
      }),
      db
        .prepare(`UPDATE cegs SET atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`)
        .bind(user.id, agora, c.id),
      auditar(
        db,
        user,
        "CAIXA",
        `cobrou frete + taxas da ${c.nome} (${brl(frete)} + ${brl(taxa)}/joiner)`,
        c.id,
      ),
    ],
  );
  return json({ ok: true });
}

async function chegou(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await caixaDaEquipe(ctx);
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?1 AND status = 'TRANSITO_BR')
            AND EXISTS (SELECT 1 FROM caixa_cobrancas WHERE ceg_id = ?1)`,
      binds: [c.id],
    },
    "cobre o frete e as taxas antes de marcar a chegada.",
    [
      ...moverCaixa(ctx, c.id, "CHEGOU_BR", "CHEGOU_GOM"),
      auditar(db, user, "CAIXA", `marcou que a ${c.nome} chegou na comunidade`, c.id),
      notificarJoinersDaCeg(db, c.id, {
        tipo: "CEG_STATUS",
        titulo: `${c.nome} chegou no Brasil`,
        mensagem: montar("caixa_chegou", { caixa: c.nome }),
        link: "/cegs",
      }),
    ],
  );
  return json({ ok: true });
}

async function liberarEnvio(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await caixaDaEquipe(ctx);
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    { sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ? AND status = 'CHEGOU_BR')`, binds: [c.id] },
    "a caixa ainda não chegou na comunidade.",
    [
      ...moverCaixa(ctx, c.id, "FINALIZADA", "ENVIO_LIBERADO"),
      auditar(db, user, "CAIXA", `liberou o envio nacional da ${c.nome}`, c.id),
      notificarJoinersDaCeg(db, c.id, {
        tipo: "CEG_STATUS",
        titulo: "envio nacional liberado",
        mensagem: montar("caixa_liberada", { caixa: c.nome }),
        link: "/envios",
      }),
    ],
  );
  return json({ ok: true });
}

/** GOM confere o frete + taxas de uma joiner. Exige um comprovante já anexado. */
async function confirmarFrete(ctx: Ctx) {
  const { db, user, params } = ctx;
  const c = await caixaDaEquipe(ctx);
  const joiner = await db
    .prepare(
      `SELECT u.id, u.username FROM caixa_cobranca_joiners j JOIN users u ON u.id = j.joiner_id
        WHERE j.ceg_id = ? AND j.joiner_id = ?`,
    )
    .bind(c.id, params["joiner"])
    .first<{ id: string; username: string }>();
  if (!joiner) throw naoEncontrado();
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM caixa_cobranca_joiners
              WHERE ceg_id = ?1 AND joiner_id = ?2 AND pago_em IS NULL)
            AND EXISTS (SELECT 1 FROM comprovantes
              WHERE contexto = 'COBRANCA_CAIXA' AND ref_id = ?1 AND joiner_id = ?2)`,
      binds: [c.id, joiner.id],
    },
    "falta o comprovante, ou este pagamento já foi confirmado.",
    [
      db
        .prepare(
          `UPDATE caixa_cobranca_joiners SET pago_em = ?, confirmado_por_id = ?
            WHERE ceg_id = ? AND joiner_id = ?`,
        )
        .bind(agoraIso(), user.id, c.id, joiner.id),
      auditar(
        db,
        user,
        "PAGAMENTO",
        `confirmou o frete + taxas da ${c.nome} de ${joiner.username}`,
        c.id,
      ),
      notificar(db, joiner.id, {
        comunidadeId: comunidadeDaSessao(user),
        tipo: "PAGAMENTO_CONFIRMADO",
        titulo: "frete + taxas confirmados",
        mensagem: montar("caixa_paga", { caixa: c.nome }),
        link: "/compras",
      }),
    ],
  );
  return json({ ok: true });
}

export const rotasPedidos = [
  rota("GET", "/api/pedidos", EQUIPE_E_JOINER, listar),
  rota("POST", "/api/pedidos", ["JOINER"], criar),
  rota("POST", "/api/pedidos/:id/status", ["GOM"], mudarStatus),
  rota("POST", "/api/pedidos/:id/confirmar-compra", ["GOM"], confirmarCompra),
  rota("GET", "/api/proofs/:id", EQUIPE_E_JOINER, verProof),
  rota("POST", "/api/caixas/:id/fechar", ["GOM"], fechar),
  rota("POST", "/api/caixas/:id/cobranca", ["GOM"], cobrar),
  rota("POST", "/api/caixas/:id/cobranca/:joiner/pago", ["GOM"], confirmarFrete),
  rota("POST", "/api/caixas/:id/chegou", ["GOM"], chegou),
  rota("POST", "/api/caixas/:id/liberar-envio", ["GOM"], liberarEnvio),
];
