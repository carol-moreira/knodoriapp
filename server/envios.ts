/** Envios nacionais: pedido da joiner, etapas da GOM, pendências, entrega e avaliação. */

import { z } from "zod";
import {
  ANTES_DE_POSTAR,
  BR_ESTADOS,
  MODALIDADE_META,
  PRAZO_PAGAMENTO_DIAS,
  enderecoValido,
  rotuloEtapa,
  type DadosEnvios,
  type EnvioNacional,
  type EventoEnvio,
  type ItemEnvio,
  type ModalidadeEnvio,
  type StatusEnvio,
} from "../src/app/lib/envios-types";
import type { AuthUser } from "../src/app/lib/auth";
import type { TipoNotificacao } from "../src/app/lib/notificacoes-types";
import { comprovantesPorRef } from "./comprovantes";
import {
  auditar,
  autoria,
  brl,
  centavos,
  dataHora,
  notificar,
  notificarEquipe,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

// ── Leitura ─────────────────────────────────────────────────────────────────

/** Envios que a sessão pode ver. */
const visiveis = (user: AuthUser): { sql: string; binds: unknown[] } =>
  user.role === "GOM"
    ? { sql: `SELECT id FROM envios WHERE comunidade_id = ?`, binds: [comunidadeDaSessao(user)] }
    : { sql: `SELECT id FROM envios WHERE joiner_id = ?`, binds: [user.id] };

/**
 * Itens de uma joiner (?1) prontos para envio: pedidos mercari com envio liberado e claims pagos
 * de CEGs que chegaram, fora de outro envio e sem repasse em análise.
 */
const PRONTOS = `
  SELECT 'MERCARI' AS origem, p.id AS ref_id, p.comunidade_id, ${itensJson("p.id")} AS itens,
         NULL AS descricao, COALESCE(c.nome, 'caixa mercari') AS ceg_nome, p.data_solicitacao AS desde
    FROM pedidos_mercari p LEFT JOIN cegs c ON c.id = p.ceg_id
   WHERE p.joiner_id = ?1 AND p.status = 'ENVIO_LIBERADO'
     AND NOT EXISTS (SELECT 1 FROM envio_itens e WHERE e.origem = 'MERCARI' AND e.ref_id = p.id)
     AND NOT EXISTS (SELECT 1 FROM repasses r WHERE r.pedido_id = p.id AND r.status = 'PENDENTE')
  UNION ALL
  SELECT 'CLAIM', i.id, c.comunidade_id, NULL, '#' || i.codigo || ' ' || i.nome, c.nome, k.criado_em
    FROM ceg_items i JOIN claims k ON k.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
   WHERE k.joiner_id = ?1 AND i.status = 'CONFIRMADO' AND i.abandonado = 0 AND i.pagamento = 'PAGO'
     AND c.status IN ('CHEGOU_BR','FINALIZADA')
     AND NOT EXISTS (SELECT 1 FROM envio_itens e WHERE e.origem = 'CLAIM' AND e.ref_id = i.id)`;

interface ProntoRow {
  origem: ItemEnvio["origem"];
  ref_id: string;
  comunidade_id: string;
  itens: string | null;
  descricao: string | null;
  ceg_nome: string;
}

const prontosDa = async (db: D1Database, joinerId: string) =>
  (await db.prepare(`${PRONTOS} ORDER BY desde`).bind(joinerId).all<ProntoRow>()).results.map(
    (r) => ({
      origem: r.origem,
      refId: r.ref_id,
      descricao: r.descricao ?? resumoDosItens(r.itens),
      cegNome: r.ceg_nome,
      comunidadeId: r.comunidade_id,
    }),
  );

interface EnvioRow {
  id: string;
  comunidade_id: string;
  joiner_id: string;
  joiner_nome: string;
  joiner_username: string;
  joiner_telefone: string | null;
  modalidade: ModalidadeEnvio;
  cep: string | null;
  rua: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  estado: string | null;
  observacao: string | null;
  frete_cents: number | null;
  prazo_pagamento: string | null;
  rastreio: string | null;
  status: StatusEnvio;
  etapa_antes_de_aguardar: StatusEnvio | null;
}

async function listar({ db, user }: Ctx) {
  const v = visiveis(user);
  const joiner = user.role === "JOINER";
  const de = <T>(sql: string) =>
    db
      .prepare(sql)
      .bind(...v.binds)
      .all<T>();
  const [envios, itens, eventos, feedbacks, comprovantes, prontos, aCaminho] = await Promise.all([
    de<EnvioRow>(`SELECT * FROM envios WHERE id IN (${v.sql}) ORDER BY criado_em DESC`),
    de<{
      envio_id: string;
      origem: ItemEnvio["origem"];
      ref_id: string;
      descricao: string;
      ceg_nome: string;
    }>(`SELECT * FROM envio_itens WHERE envio_id IN (${v.sql}) ORDER BY rowid`),
    de<{
      envio_id: string;
      status: StatusEnvio;
      nota: string | null;
      por_id: string;
      nome: string;
      username: string;
      em: string;
    }>(
      `SELECT e.envio_id, e.status, e.nota, e.por_id, e.em, u.nome, u.username FROM envio_eventos e
         JOIN users u ON u.id = e.por_id WHERE e.envio_id IN (${v.sql}) ORDER BY e.em, e.rowid`,
    ),
    de<{
      envio_id: string;
      nota: number;
      texto: string | null;
      por_id: string;
      nome: string;
      username: string;
      em: string;
    }>(
      `SELECT f.*, u.nome, u.username FROM envio_feedbacks f JOIN users u ON u.id = f.por_id
        WHERE f.envio_id IN (${v.sql})`,
    ),
    comprovantesPorRef(db, "ENVIO", v),
    joiner ? prontosDa(db, user.id) : [],
    joiner
      ? db
          .prepare(
            `SELECT COUNT(*) AS n FROM ceg_items i JOIN claims k ON k.id = i.claim_id
               JOIN cegs c ON c.id = i.ceg_id
              WHERE k.joiner_id = ? AND i.status = 'CONFIRMADO' AND i.abandonado = 0
                AND (COALESCE(i.pagamento,'PENDENTE') <> 'PAGO'
                     OR c.status NOT IN ('CHEGOU_BR','FINALIZADA'))`,
          )
          .bind(user.id)
          .first<{ n: number }>()
      : null,
  ]);

  const porId = new Map<string, EnvioNacional>();
  for (const r of envios.results) {
    porId.set(r.id, {
      id: r.id,
      comunidadeId: r.comunidade_id,
      joinerId: r.joiner_id,
      joinerNome: r.joiner_nome,
      joinerUsername: r.joiner_username,
      joinerTelefone: r.joiner_telefone ?? undefined,
      itens: [],
      endereco: r.cep
        ? {
            cep: r.cep,
            rua: r.rua ?? "",
            numero: r.numero ?? "",
            complemento: r.complemento ?? "",
            bairro: r.bairro ?? "",
            cidade: r.cidade ?? "",
            estado: r.estado ?? "",
          }
        : undefined,
      modalidade: r.modalidade,
      observacao: r.observacao ?? undefined,
      frete: r.frete_cents === null ? undefined : r.frete_cents / 100,
      prazoPagamento: r.prazo_pagamento ?? undefined,
      comprovantes: comprovantes.get(r.id),
      rastreio: r.rastreio ?? undefined,
      status: r.status,
      eventos: [],
    });
  }
  for (const i of itens.results) {
    porId.get(i.envio_id)?.itens.push({
      origem: i.origem,
      refId: i.ref_id,
      descricao: i.descricao,
      cegNome: i.ceg_nome,
    });
  }
  for (const e of eventos.results) {
    const por = autoria(e.por_id, e.nome, e.username, e.em);
    if (por) {
      const evento: EventoEnvio = { status: e.status, por, nota: e.nota ?? undefined };
      porId.get(e.envio_id)?.eventos.push(evento);
    }
  }
  for (const f of feedbacks.results) {
    const envio = porId.get(f.envio_id);
    const por = autoria(f.por_id, f.nome, f.username, f.em);
    if (envio && por) envio.feedback = { nota: f.nota, texto: f.texto ?? undefined, por };
  }
  return json({
    envios: [...porId.values()],
    prontos,
    aCaminho: aCaminho?.n ?? 0,
  } satisfies DadosEnvios);
}

// ── Pedido da joiner ────────────────────────────────────────────────────────

const texto = (max: number) => z.string().trim().max(max);
const NovoEnvioSchema = z
  .object({
    itens: z
      .array(z.object({ origem: z.enum(["MERCARI", "CLAIM"]), refId: z.string().max(100) }))
      .min(1, "escolha pelo menos um item.")
      .max(100),
    modalidade: z.enum(["PAC", "SEDEX", "RETIRADA"]),
    endereco: z
      .object({
        cep: texto(12),
        rua: texto(200),
        numero: texto(20),
        complemento: texto(100),
        bairro: texto(100),
        cidade: texto(100),
        estado: z.string().refine((uf) => BR_ESTADOS.includes(uf), "escolha o estado."),
      })
      .optional(),
    observacao: texto(500).optional(),
  })
  .refine(
    (n) => n.modalidade === "RETIRADA" || (!!n.endereco && enderecoValido(n.endereco)),
    "preencha o endereço (CEP, rua, número e cidade).",
  );

async function solicitar({ db, user, request }: Ctx) {
  const n = await corpo(request, NovoEnvioSchema);
  const pedidos = new Set(n.itens.map((i) => `${i.origem}|${i.refId}`));
  const itens = (await prontosDa(db, user.id)).filter((i) => pedidos.has(`${i.origem}|${i.refId}`));
  const mudou = "algum item não está mais disponível. confira a lista e tente de novo.";
  if (itens.length !== pedidos.size) throw new ErroHttp(409, mudou);
  const comunidadeId = itens[0].comunidadeId;
  if (itens.some((i) => i.comunidadeId !== comunidadeId)) {
    throw new ErroHttp(
      400,
      "cada envio leva itens de uma comunidade só. faça um pedido para cada.",
    );
  }
  const conta = await db
    .prepare(`SELECT telefone FROM users WHERE id = ?`)
    .bind(user.id)
    .first<{ telefone: string | null }>();
  const id = novoId("env");
  const e = n.modalidade === "RETIRADA" ? undefined : n.endereco;
  const agora = agoraIso();
  try {
    await transacao(
      db,
      {
        sql: `(SELECT COUNT(*) FROM (${PRONTOS}) x JOIN json_each(?2) j
                ON x.origem || '|' || x.ref_id = j.value) = ?3`,
        binds: [user.id, JSON.stringify([...pedidos]), pedidos.size],
      },
      mudou,
      [
        db
          .prepare(
            `INSERT INTO envios (id, comunidade_id, joiner_id, joiner_nome, joiner_username,
               joiner_telefone, modalidade, cep, rua, numero, complemento, bairro, cidade, estado,
               observacao, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            id,
            comunidadeId,
            user.id,
            user.nome,
            user.username,
            conta?.telefone ?? null,
            n.modalidade,
            e?.cep.replace(/\D/g, "") ?? null,
            e?.rua ?? null,
            e?.numero ?? null,
            e?.complemento || null,
            e?.bairro || null,
            e?.cidade ?? null,
            e?.estado ?? null,
            n.observacao || null,
            agora,
          ),
        ...itens.map((i) =>
          db
            .prepare(
              `INSERT INTO envio_itens (envio_id, origem, ref_id, descricao, ceg_nome)
               VALUES (?,?,?,?,?)`,
            )
            .bind(id, i.origem, i.refId, i.descricao, i.cegNome),
        ),
        evento(db, id, "PENDENTE", user, agora),
        auditar(
          db,
          user,
          "ENVIO",
          `pediu envio nacional (${MODALIDADE_META[n.modalidade].label}) de ${itens.length} item(ns)`,
          id,
          comunidadeId,
        ),
        notificarEquipe(db, comunidadeId, {
          tipo: "PACOTE_NOVO",
          titulo: "novo pedido de envio nacional 📦",
          mensagem: `${user.username} pediu ${MODALIDADE_META[n.modalidade].label} de ${itens.length} item(ns).`,
          link: "/envios",
        }),
      ],
    );
  } catch (err) {
    if (violouUnique(err)) throw new ErroHttp(409, mudou);
    throw err;
  }
  return json({ id }, 201);
}

// ── Etapas ──────────────────────────────────────────────────────────────────

const evento = (
  db: D1Database,
  envioId: string,
  status: StatusEnvio,
  user: AuthUser,
  em: string,
  nota?: string,
) =>
  db
    .prepare(
      `INSERT INTO envio_eventos (id, envio_id, status, nota, por_id, em) VALUES (?,?,?,?,?,?)`,
    )
    .bind(novoId("eve"), envioId, status, nota ?? null, user.id, em);

/** Envio visível para a sessão, ou 404. */
async function envioDaSessao({ db, user, params }: Ctx): Promise<EnvioRow> {
  const v = visiveis(user);
  const row = await db
    .prepare(`SELECT * FROM envios WHERE id = ? AND id IN (${v.sql})`)
    .bind(params["id"], ...v.binds)
    .first<EnvioRow>();
  if (!row) throw naoEncontrado();
  return row;
}

/** Avisa o outro lado: a joiner, quando quem age é a GOM, e vice-versa. */
const avisarOutroLado = (
  { db, user }: Ctx,
  e: EnvioRow,
  tipo: TipoNotificacao,
  titulo: string,
  mensagem: string,
) => {
  const aviso = { tipo, titulo, mensagem, link: "/envios" };
  return user.role === "JOINER"
    ? notificarEquipe(db, e.comunidade_id, aviso)
    : notificar(db, e.joiner_id, aviso);
};

interface Passo {
  para: StatusEnvio;
  nota?: string;
  /** Resposta (409) quando o envio não está mais na etapa lida. */
  erro: string;
  /** Exigência extra, conferida na gravação. */
  condicao?: string;
  /** Colunas gravadas junto (nomes fixos no código). */
  colunas?: Record<string, string | number | null>;
  aviso: [TipoNotificacao, titulo: string, mensagem: string];
  extras?: D1PreparedStatement[];
}

/** Muda a etapa: evento assinado, auditoria e aviso, tudo ou nada. */
async function avancar(ctx: Ctx, e: EnvioRow, p: Passo): Promise<Response> {
  const { db, user } = ctx;
  const colunas = Object.entries(p.colunas ?? {});
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM envios WHERE id = ?1 AND status = ?2) ${p.condicao ? `AND ${p.condicao}` : ""}`,
      binds: [e.id, e.status],
    },
    p.erro,
    [
      db
        .prepare(
          `UPDATE envios SET status = ?${colunas.map(([c]) => `, ${c} = ?`).join("")} WHERE id = ?`,
        )
        .bind(p.para, ...colunas.map(([, v]) => v), e.id),
      evento(db, e.id, p.para, user, agora, p.nota),
      ...(p.extras ?? []),
      auditar(
        db,
        user,
        "ENVIO",
        `envio de ${e.joiner_username}: ${rotuloEtapa(p.para, e.modalidade)}${p.nota ? ` (${p.nota})` : ""}`,
        e.id,
        e.comunidade_id,
      ),
      avisarOutroLado(ctx, e, ...p.aviso),
    ],
  );
  return json({ ok: true });
}

/** O envio precisa estar em `de`; senão, 409 com a explicação. */
const exigirEtapa = (e: EnvioRow, de: StatusEnvio, erro: string) => {
  if (e.status !== de) throw new ErroHttp(409, erro);
};

async function embalar(ctx: Ctx) {
  const e = await envioDaSessao(ctx);
  const erro = "este envio já foi embalado ou cancelado.";
  exigirEtapa(e, "PENDENTE", erro);
  return avancar(ctx, e, {
    para: "EMBALADO",
    erro,
    aviso: [
      "PACOTE_STATUS",
      "pacote embalado 📦",
      e.modalidade === "RETIRADA"
        ? `${ctx.user.username} embalou seus itens. já já fica pronto para retirada.`
        : `${ctx.user.username} embalou seus itens e vai mandar a cotação do frete.`,
    ],
  });
}

const CotacaoSchema = z.object({
  valor: z.number().min(0.01, "informe o valor do frete.").max(100_000),
});

async function cotar(ctx: Ctx) {
  const { valor } = await corpo(ctx.request, CotacaoSchema);
  const e = await envioDaSessao(ctx);
  if (e.modalidade === "RETIRADA") throw new ErroHttp(409, "retirada em mãos não tem frete.");
  const erro = "embale o pacote antes de cotar o frete.";
  exigirEtapa(e, "EMBALADO", erro);
  const frete = centavos(valor);
  const prazo = new Date(Date.now() + PRAZO_PAGAMENTO_DIAS * 86_400_000).toISOString();
  return avancar(ctx, e, {
    para: "COTACAO_ENVIADA",
    nota: `frete ${brl(frete)}`,
    erro,
    colunas: { frete_cents: frete, prazo_pagamento: prazo },
    aviso: [
      "COTACAO_FRETE",
      "cotação de frete disponível 💸",
      `${ctx.user.username} cotou o frete em ${brl(frete)}. pague até ${dataHora(prazo)} e anexe o comprovante em envios.`,
    ],
  });
}

async function confirmarPagamento(ctx: Ctx) {
  const e = await envioDaSessao(ctx);
  exigirEtapa(e, "COTACAO_ENVIADA", "este envio não espera pagamento.");
  return avancar(ctx, e, {
    para: "FRETE_PAGO",
    nota: "frete pago",
    erro: "anexe o comprovante do frete.",
    condicao: `EXISTS (SELECT 1 FROM comprovantes WHERE contexto = 'ENVIO' AND ref_id = ?1)`,
    aviso: [
      "PAGAMENTO_CONFIRMADO",
      "frete pago ✓",
      `${ctx.user.username} conferiu o pagamento do frete. seu pacote vai ser postado.`,
    ],
  });
}

const PostarSchema = z.object({ rastreio: z.string().max(40).optional().default("") });

async function postar(ctx: Ctx) {
  const dados = await corpo(ctx.request, PostarSchema);
  const e = await envioDaSessao(ctx);
  const { username } = ctx.user;
  if (e.modalidade === "RETIRADA") {
    const erro = "embale o pacote antes.";
    exigirEtapa(e, "EMBALADO", erro);
    return avancar(ctx, e, {
      para: "A_CAMINHO",
      nota: "pronto para retirada",
      erro,
      aviso: [
        "PACOTE_STATUS",
        "pronto para retirada 🎁",
        `${username} separou seus itens — combine a retirada pelo chat.`,
      ],
    });
  }
  const erro = "o frete ainda não foi pago.";
  exigirEtapa(e, "FRETE_PAGO", erro);
  const codigo = dados.rastreio.toUpperCase().replace(/\s+/g, "");
  if (!/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(codigo)) {
    throw new ErroHttp(400, "código de rastreio inválido (ex: AA123456785BR).");
  }
  return avancar(ctx, e, {
    para: "A_CAMINHO",
    nota: `rastreio ${codigo}`,
    erro,
    colunas: { rastreio: codigo },
    extras: [
      ctx.db
        .prepare(
          `UPDATE pedidos_mercari SET rastreio = ? WHERE id IN
             (SELECT ref_id FROM envio_itens WHERE envio_id = ? AND origem = 'MERCARI')`,
        )
        .bind(codigo, e.id),
    ],
    aviso: [
      "PACOTE_STATUS",
      "seu pacote está a caminho 🚚",
      `${username} postou seu pacote. rastreio: ${codigo}`,
    ],
  });
}

/** GOM marca a entrega, ou a joiner confirma que recebeu. */
async function entregue(ctx: Ctx) {
  const e = await envioDaSessao(ctx);
  const erro = "este envio não está a caminho.";
  exigirEtapa(e, "A_CAMINHO", erro);
  return avancar(ctx, e, {
    para: "ENTREGUE",
    erro,
    aviso:
      ctx.user.role === "JOINER"
        ? [
            "PACOTE_STATUS",
            "envio recebido 💖",
            `${ctx.user.username} confirmou que recebeu o pacote.`,
          ]
        : [
            "PACOTE_STATUS",
            `pacote ${rotuloEtapa("ENTREGUE", e.modalidade)} ✓`,
            `${ctx.user.username} marcou seu envio como entregue. conta pra gente como chegou!`,
          ],
  });
}

const MotivoSchema = z.object({
  motivo: z.string().trim().min(5, "explique o motivo para a joiner.").max(500),
});

async function aguardar(ctx: Ctx) {
  const { motivo } = await corpo(ctx.request, MotivoSchema);
  const e = await envioDaSessao(ctx);
  const erro = "este envio não pode ficar aguardando agora.";
  if (!ANTES_DE_POSTAR.includes(e.status) && e.status !== "A_CAMINHO") {
    throw new ErroHttp(409, erro);
  }
  return avancar(ctx, e, {
    para: "AGUARDANDO",
    nota: motivo,
    erro,
    colunas: { etapa_antes_de_aguardar: e.status },
    aviso: ["PACOTE_STATUS", "pacote aguardando ⏳", `seu envio está aguardando: ${motivo}`],
  });
}

/** Pendência resolvida: volta para a etapa em que estava. */
async function retomar(ctx: Ctx) {
  const e = await envioDaSessao(ctx);
  const erro = "este envio não está aguardando.";
  exigirEtapa(e, "AGUARDANDO", erro);
  const etapa = e.etapa_antes_de_aguardar ?? "PENDENTE";
  return avancar(ctx, e, {
    para: etapa,
    nota: "pendência resolvida",
    erro,
    colunas: { etapa_antes_de_aguardar: null },
    aviso: [
      "PACOTE_STATUS",
      "pendência resolvida ✓",
      `${ctx.user.username} resolveu a pendência — seu envio voltou para “${rotuloEtapa(etapa, e.modalidade)}”.`,
    ],
  });
}

const FeedbackSchema = z.object({
  nota: z.number().int().min(1, "escolha de 1 a 5 estrelas.").max(5),
  texto: texto(1000).optional().default(""),
});

async function avaliar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const f = await corpo(request, FeedbackSchema);
  const e = await envioDaSessao(ctx);
  const erro = "este envio ainda não foi entregue, ou já foi avaliado.";
  exigirEtapa(e, "ENTREGUE", erro);
  return avancar(ctx, e, {
    para: "FEEDBACK_FEITO",
    nota: `${f.nota}★${f.texto ? ` — ${f.texto}` : ""}`,
    erro,
    extras: [
      db
        .prepare(
          `INSERT INTO envio_feedbacks (envio_id, nota, texto, por_id, em) VALUES (?,?,?,?,?)`,
        )
        .bind(e.id, f.nota, f.texto || null, user.id, agoraIso()),
    ],
    aviso: [
      "PACOTE_STATUS",
      `feedback do envio: ${"★".repeat(f.nota)}`,
      `${user.username} avaliou o pacote${f.texto ? `: “${f.texto}”` : "."}`,
    ],
  });
}

/**
 * Cancela (joiner: só enquanto pendente; GOM: até o frete pago ou durante uma pendência).
 * O envio é apagado e os itens voltam a ficar prontos; o registro fica na auditoria.
 */
async function cancelar(ctx: Ctx) {
  const { db, user } = ctx;
  const e = await envioDaSessao(ctx);
  const etapa = (e.status === "AGUARDANDO" && e.etapa_antes_de_aguardar) || e.status;
  const daJoiner = user.role === "JOINER";
  if (daJoiner ? e.status !== "PENDENTE" : !ANTES_DE_POSTAR.includes(etapa)) {
    throw new ErroHttp(
      409,
      daJoiner
        ? "a GOM já começou a preparar este envio. fale com ela para cancelar."
        : "este envio já foi postado.",
    );
  }
  await transacao(
    db,
    { sql: `EXISTS (SELECT 1 FROM envios WHERE id = ? AND status = ?)`, binds: [e.id, e.status] },
    "o envio mudou de etapa. confira e tente de novo.",
    [
      auditar(db, user, "ENVIO", `cancelou o envio de ${e.joiner_username}`, e.id, e.comunidade_id),
      avisarOutroLado(
        ctx,
        e,
        "PACOTE_STATUS",
        "envio cancelado",
        daJoiner
          ? `${user.username} cancelou o pedido de envio.`
          : `${user.username} cancelou seu envio. os itens voltaram para “prontos para envio”.`,
      ),
      db.prepare(`DELETE FROM envios WHERE id = ?`).bind(e.id),
    ],
  );
  return json({ ok: true });
}

export const rotasEnvios = [
  rota("GET", "/api/envios", ["GOM", "JOINER"], listar),
  rota("POST", "/api/envios", ["JOINER"], solicitar),
  rota("DELETE", "/api/envios/:id", ["GOM", "JOINER"], cancelar),
  rota("POST", "/api/envios/:id/embalar", ["GOM"], embalar),
  rota("POST", "/api/envios/:id/cotacao", ["GOM"], cotar),
  rota("POST", "/api/envios/:id/pagamento", ["GOM"], confirmarPagamento),
  rota("POST", "/api/envios/:id/postar", ["GOM"], postar),
  rota("POST", "/api/envios/:id/entregue", ["GOM", "JOINER"], entregue),
  rota("POST", "/api/envios/:id/aguardando", ["GOM"], aguardar),
  rota("POST", "/api/envios/:id/retomar", ["GOM"], retomar),
  rota("POST", "/api/envios/:id/feedback", ["JOINER"], avaliar),
];
