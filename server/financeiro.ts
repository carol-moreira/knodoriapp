/** Devedores, cobranças e totais da GOM; extrato da joiner. Tudo somado dos registros. */

import { z } from "zod";
import type {
  CompraExtrato,
  ContextoPagamento,
  Debito,
  Devedor,
  Extrato,
  FreteExtrato,
  Pendencia,
  ResultadoDisparo,
  ResumoGom,
  TipoDebito,
} from "../src/app/lib/financeiro-types";
import {
  MAX_POR_DISPARO,
  somaDebitos,
  telefoneWhatsApp,
  textoTotal,
} from "../src/app/lib/financeiro-types";
import { regraAtraso } from "../src/app/lib/atraso";
import { taxaDeAtraso } from "./atraso";
import { auditar, autoria, avatarSql, centavos, notificar, novoId, transacao } from "./comum";
import { comprovantesPorRef } from "./comprovantes";
import { exigirJoiner, itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeAtiva, comunidadeDaSessao, rota, type Ctx } from "./rotas";
import { enviarPagamentoLiberado, whatsappLigado } from "./whatsapp";

type OrigemDebito = "MERCARI" | "CLAIM" | "CAIXA" | "ENVIO";

interface DebitoRow {
  id: string;
  joiner_id: string;
  tipo: TipoDebito;
  origem: OrigemDebito;
  ref_id: string;
  caixa: string | null;
  descricao: string | null;
  itens: string | null;
  /** Nulo no frete nacional, combinado fora do app. */
  valor_cents: number | null;
  desde: string;
}

const DEBITOS = `SELECT d.id, d.joiner_id, d.tipo, d.origem, d.ref_id, d.descricao, d.valor_cents, d.desde,
  CASE WHEN d.origem = 'MERCARI' THEN ${itensJson("d.ref_id")} END AS itens,
  CASE WHEN d.origem = 'CAIXA' THEN (SELECT c.nome FROM ceg_cobrancas b JOIN cegs c ON c.id = b.ceg_id
                                         WHERE b.id = d.ref_id) END AS caixa
  FROM vw_debitos d`;

const paraDebito = (r: DebitoRow): Debito => ({
  id: r.id,
  tipo: r.tipo,
  descricao: r.descricao ?? `${resumoDosItens(r.itens)} (pedido mercari)`,
  valor: r.valor_cents === null ? undefined : r.valor_cents / 100,
  desde: r.desde,
});

async function devedores({ db, user }: Ctx) {
  const id = comunidadeDaSessao(user);
  const [debitos, joiners, cobrancas] = await Promise.all([
    db.prepare(`${DEBITOS} WHERE d.comunidade_id = ? ORDER BY d.desde`).bind(id).all<DebitoRow>(),
    db
      .prepare(
        `SELECT u.id, u.nome, u.username, u.telefone, u.whatsapp_pagamentos_em, ${avatarSql("u")} AS avatar
           FROM users u
          WHERE u.id IN (SELECT joiner_id FROM vw_debitos WHERE comunidade_id = ?)`,
      )
      .bind(id)
      .all<{
        id: string;
        nome: string;
        username: string;
        telefone: string | null;
        whatsapp_pagamentos_em: string | null;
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
          whatsapp: !!j.whatsapp_pagamentos_em && !!telefoneWhatsApp(j.telefone ?? ""),
          debitos: lista,
          total: somaDebitos(lista),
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

/** Condição de transação: uma cobrança por minuto para cada joiner. */
const cobradaHaPouco = (comunidadeId: string, joinerId: string) => ({
  sql: `NOT EXISTS (SELECT 1 FROM cobrancas WHERE comunidade_id = ? AND joiner_id = ? AND data > ?)`,
  binds: [comunidadeId, joinerId, new Date(Date.now() - 60_000).toISOString()],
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
  const cobrados = results.map(paraDebito);
  const total = somaDebitos(cobrados);
  const quanto = textoTotal(cobrados);
  const lista = cobrados.map((d) => d.descricao).join(", ");
  const joiner = await db
    .prepare(`SELECT username FROM users WHERE id = ?`)
    .bind(d.joinerId)
    .first<{ username: string }>();
  const montar = await mensagensDaEquipe(db, user);
  const id = novoId("cob");
  const agora = agoraIso();
  await transacao(
    db,
    cobradaHaPouco(comunidadeId, d.joinerId),
    "você acabou de enviar uma cobrança para esta conta. espere um minuto.",
    [
      db
        .prepare(
          `INSERT INTO cobrancas (id, comunidade_id, joiner_id, valor_cents, mensagem, data, por_id)
           VALUES (?,?,?,?,?,?,?)`,
        )
        .bind(id, comunidadeId, d.joinerId, centavos(total), d.mensagem, agora, user.id),
      db
        .prepare(
          `INSERT INTO cobranca_debitos (cobranca_id, debito_id) SELECT ?, value FROM json_each(?)`,
        )
        .bind(id, JSON.stringify(ids)),
      auditar(db, user, "COBRANCA", `cobrou ${joiner?.username}: ${quanto} (${lista})`, id),
      notificar(db, d.joinerId, {
        comunidadeId: comunidadeDaSessao(user),
        tipo: "COBRANCA",
        titulo: "pagamento pendente",
        mensagem: montar("aviso_cobranca", { total: quanto, itens: lista }),
        link: "/financeiro",
      }),
    ],
  );
  return json({ id, valor: total }, 201);
}

const DisparoSchema = z.object({
  joinerIds: z.array(z.string().max(100)).min(1, "escolha quem avisar.").max(MAX_POR_DISPARO),
});

/**
 * Avisa que o pagamento está liberado, com tudo o que cada joiner tem em aberto. Todas recebem a
 * notificação do app; quem aceitou o privado recebe também no WhatsApp. Sem a API configurada (ou
 * se a Meta recusar), a resposta diz MANUAL e a GOM abre a conversa pronta.
 */
async function disparar({ db, env, user, request }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const ids = [...new Set((await corpo(request, DisparoSchema)).joinerIds)];
  const [debitos, joiners, comunidade] = await Promise.all([
    db
      .prepare(
        `${DEBITOS} WHERE d.comunidade_id = ? AND d.joiner_id IN (SELECT value FROM json_each(?))
          ORDER BY d.desde`,
      )
      .bind(comunidadeId, JSON.stringify(ids))
      .all<DebitoRow>(),
    db
      .prepare(
        `SELECT id, nome, username, telefone, whatsapp_pagamentos_em AS aceite FROM users
          WHERE id IN (SELECT value FROM json_each(?1)) AND status = 'ATIVO'
            AND (id IN (SELECT joiner_id FROM comunidade_joiners WHERE comunidade_id = ?2)
              OR id IN (SELECT joiner_id FROM vw_debitos WHERE comunidade_id = ?2))`,
      )
      .bind(JSON.stringify(ids), comunidadeId)
      .all<{
        id: string;
        nome: string;
        username: string;
        telefone: string | null;
        aceite: string | null;
      }>(),
    db
      .prepare(`SELECT nome FROM comunidades WHERE id = ?`)
      .bind(comunidadeId)
      .first<{ nome: string }>(),
  ]);
  if (joiners.results.length !== ids.length) throw naoEncontrado();
  const montar = await mensagensDaEquipe(db, user);

  const avisar = async (j: (typeof joiners.results)[number]): Promise<ResultadoDisparo> => {
    const dela = debitos.results.filter((d) => d.joiner_id === j.id);
    if (dela.length === 0) return { joinerId: j.id, canal: "PULADA", motivo: "já está em dia." };
    const devidos = dela.map(paraDebito);
    const quanto = textoTotal(devidos);
    const telefone = j.aceite ? telefoneWhatsApp(j.telefone ?? "") : null;
    const id = novoId("cob");
    try {
      await transacao(
        db,
        cobradaHaPouco(comunidadeId, j.id),
        "recebeu um aviso há menos de um minuto.",
        [
          db
            .prepare(
              `INSERT INTO cobrancas (id, comunidade_id, joiner_id, valor_cents, mensagem, data, por_id, canal)
               VALUES (?,?,?,?,?,?,?,?)`,
            )
            .bind(
              id,
              comunidadeId,
              j.id,
              centavos(somaDebitos(devidos)),
              "pagamento liberado",
              agoraIso(),
              user.id,
              telefone ? "WHATSAPP_MANUAL" : "APP",
            ),
          db
            .prepare(
              `INSERT INTO cobranca_debitos (cobranca_id, debito_id)
               SELECT ?, value FROM json_each(?)`,
            )
            .bind(id, JSON.stringify(dela.map((d) => d.id))),
          auditar(db, user, "COBRANCA", `avisou ${j.username}: ${quanto} liberado`, id),
          notificar(db, j.id, {
            comunidadeId: comunidadeDaSessao(user),
            tipo: "COBRANCA",
            titulo: "pagamento liberado",
            mensagem: montar("aviso_liberado", { total: quanto }),
            link: "/financeiro",
          }),
        ],
      );
    } catch (e) {
      if (e instanceof ErroHttp) return { joinerId: j.id, canal: "PULADA", motivo: e.message };
      throw e;
    }
    if (!telefone) return { joinerId: j.id, canal: "APP" };
    if (!whatsappLigado(env)) return { joinerId: j.id, canal: "MANUAL" };
    const mensagemId = await enviarPagamentoLiberado(env, telefone, {
      nome: j.nome.split(" ")[0],
      comunidade: comunidade!.nome,
      valor: quanto,
    });
    if (!mensagemId) return { joinerId: j.id, canal: "MANUAL" };
    await db
      .prepare(`UPDATE cobrancas SET canal = 'WHATSAPP', whatsapp_id = ? WHERE id = ?`)
      .bind(mensagemId, id)
      .run();
    return { joinerId: j.id, canal: "WHATSAPP" };
  };
  return json(await Promise.all(joiners.results.map(avisar)));
}

async function resumo({ db, user }: Ctx) {
  const r = (await db
    .prepare(
      `SELECT
        (SELECT COALESCE(SUM(valor_cents), 0) FROM vw_compras WHERE comunidade_id = ?1 AND pago
            -- Item que quem é responsável atrelou a si não é dinheiro recebido
            AND joiner_id <> (SELECT gom_id FROM comunidades WHERE id = ?1)) AS itens,
        (SELECT COALESCE(SUM(j.frete_cents + j.taxa_cents), 0) FROM ceg_cobranca_joiners j
           JOIN ceg_cobrancas b ON b.id = j.cobranca_id JOIN cegs c ON c.id = b.ceg_id
          WHERE c.comunidade_id = ?1 AND j.pago_em IS NOT NULL
            AND j.joiner_id <> (SELECT gom_id FROM comunidades WHERE id = ?1))
        + (SELECT COALESCE(SUM(m.valor_cents), 0) FROM multas_atraso m
            WHERE m.comunidade_id = ?1 AND ${MULTA_PAGA})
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

/**
 * Frete do envio (alias `e`) já conferido pela GOM, mesmo que ele esteja parado numa pendência.
 * Só os envios antigos têm o valor (`frete_cents`).
 */
const FRETE_NACIONAL_PAGO = `COALESCE(e.modalidade, '') <> 'RETIRADA' AND
  CASE e.status WHEN 'AGUARDANDO' THEN e.etapa_antes_de_aguardar ELSE e.status END
  IN ('FRETE_PAGO','A_CAMINHO','ENTREGUE','FEEDBACK_FEITO')`;

/** Taxa de atraso (alias `m`) de um pagamento que a equipe já conferiu. */
const MULTA_PAGA = `CASE m.contexto
  WHEN 'CEG_ITEM' THEN EXISTS (SELECT 1 FROM ceg_items i JOIN claims k ON k.id = i.claim_id
    WHERE i.id = m.ref_id AND k.joiner_id = m.joiner_id AND i.pagamento = 'PAGO')
  ELSE EXISTS (SELECT 1 FROM ceg_cobranca_joiners j WHERE j.cobranca_id = m.ref_id
    AND j.joiner_id = m.joiner_id AND j.pago_em IS NOT NULL) END`;

const CONTEXTO: Record<OrigemDebito, ContextoPagamento> = {
  MERCARI: "PEDIDO_MERCARI",
  CLAIM: "CEG_ITEM",
  CAIXA: "COBRANCA_CAIXA",
  ENVIO: "ENVIO",
};

/** Débitos da joiner como pagamentos: frete, taxas e atraso do mesmo registro viram um só. */
async function paraPendencias(
  db: D1Database,
  joinerId: string,
  rows: DebitoRow[],
  vencimentos: Map<string, string>,
) {
  const comprovantes = new Map(
    await Promise.all(
      [...new Set(rows.map((r) => r.origem))].map(async (origem) => {
        const refs = {
          sql: `SELECT value FROM json_each(?)`,
          binds: [JSON.stringify(rows.filter((r) => r.origem === origem).map((r) => r.ref_id))],
        };
        return [origem, await comprovantesPorRef(db, CONTEXTO[origem], refs, joinerId)] as const;
      }),
    ),
  );
  const pendencias = new Map<string, Pendencia>();
  for (const r of rows) {
    const chave = `${r.origem}|${r.ref_id}`;
    const outra = pendencias.get(chave);
    if (outra) {
      outra.valor = somaDebitos([outra, paraDebito(r)]);
      if (r.tipo === "ATRASO") {
        outra.atraso = (r.valor_cents ?? 0) / 100;
      } else {
        outra.tipo = "FRETE";
        outra.descricao = `frete e taxas · ${r.caixa}`;
      }
      continue;
    }
    const enviados = comprovantes.get(r.origem);
    pendencias.set(chave, {
      ...paraDebito(r),
      vence: vencimentos.get(chave),
      pagar: { contexto: CONTEXTO[r.origem], refId: r.ref_id },
      comprovantes:
        enviados?.get(r.origem === "CAIXA" ? `${r.ref_id}|${joinerId}` : r.ref_id) ?? [],
    });
  }
  return [...pendencias.values()];
}

/** Só o que é da comunidade ativa. */
async function extrato({ db, user }: Ctx) {
  const comunidade = comunidadeAtiva(user);
  const [compras, pendencias, fretes, vencimentos, taxaAtraso] = await Promise.all([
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
          WHERE v.joiner_id = ? AND v.comunidade_id = ? AND v.pago
          ORDER BY v.data DESC LIMIT 1000`,
      )
      .bind(user.id, comunidade)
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
    db
      .prepare(
        `${DEBITOS} WHERE d.joiner_id = ? AND d.comunidade_id = ?
          ORDER BY d.desde, d.tipo = 'ATRASO'`,
      )
      .bind(user.id, comunidade)
      .all<DebitoRow>(),
    db
      .prepare(
        `SELECT 'caixa:' || b.id AS id, 'frete e taxas · ' || c.nome AS descricao,
                j.frete_cents + j.taxa_cents AS valor_cents, b.data, j.pago_em IS NOT NULL AS pago
           FROM ceg_cobranca_joiners j JOIN ceg_cobrancas b ON b.id = j.cobranca_id
           JOIN cegs c ON c.id = b.ceg_id WHERE j.joiner_id = ?1 AND c.comunidade_id = ?2
         UNION ALL
         SELECT 'atraso:' || m.id, 'taxa de atraso · ' || CASE m.contexto
                  WHEN 'CEG_ITEM' THEN (SELECT '#' || i.codigo || ' ' || i.nome FROM ceg_items i WHERE i.id = m.ref_id)
                  ELSE (SELECT c.nome FROM ceg_cobrancas b JOIN cegs c ON c.id = b.ceg_id WHERE b.id = m.ref_id) END,
                m.valor_cents, m.em, 1
           FROM multas_atraso m
          WHERE m.joiner_id = ?1 AND m.comunidade_id = ?2 AND m.valor_cents > 0 AND ${MULTA_PAGA}
         UNION ALL
         SELECT 'envio:' || e.id, 'frete nacional' || COALESCE(' · ' || e.modalidade, ''),
                e.frete_cents, e.criado_em, 1
           FROM envios e WHERE e.joiner_id = ?1 AND e.comunidade_id = ?2 AND ${FRETE_NACIONAL_PAGO}
         ORDER BY data DESC`,
      )
      .bind(user.id, comunidade)
      .all<{
        id: string;
        descricao: string;
        valor_cents: number | null;
        data: string;
        pago: number;
      }>(),
    db
      .prepare(
        `SELECT origem || '|' || ref_id AS chave, vence FROM vw_vencimentos
          WHERE joiner_id = ? AND comunidade_id = ? AND vence IS NOT NULL`,
      )
      .bind(user.id, comunidade)
      .all<{ chave: string; vence: string }>(),
    taxaDeAtraso(db, comunidade),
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
    pendencias: await paraPendencias(
      db,
      user.id,
      pendencias.results,
      new Map(vencimentos.results.map((v) => [v.chave, v.vence])),
    ),
    regraAtraso: taxaAtraso ? regraAtraso(taxaAtraso) : undefined,
    fretes: fretes.results.map((r): FreteExtrato => ({
      id: r.id,
      descricao: r.descricao,
      valor: r.valor_cents === null ? undefined : r.valor_cents / 100,
      data: r.data,
      pago: !!r.pago,
    })),
  } satisfies Extrato);
}

export const rotasFinanceiro = [
  rota("GET", "/api/devedores", ["GOM"], devedores),
  rota("POST", "/api/cobrancas", ["GOM"], cobrar),
  rota("POST", "/api/cobrancas/disparo", ["GOM"], disparar),
  rota("GET", "/api/financeiro", ["GOM"], resumo),
  rota("GET", "/api/extrato", ["JOINER"], extrato),
];
