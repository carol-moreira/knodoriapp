/** CEGs: leitura, criação, edição, novidades e pagamentos registrados pela GOM. */

import { z } from "zod";
import {
  CEG_STATUS_META,
  type CegGOM,
  type CegStatus,
  type CobrancaCaixa,
  type Repasse,
} from "../src/app/components/gom/gerenciamento-cegs/cegs.model";
import type { AuthUser } from "../src/app/lib/auth";
import type { CegPostTipo } from "../src/app/lib/ceg-posts-types";
import { AgendaSchema, NovoItemSchema, comandoAgenda, comandoItem, codigoRepetido } from "./itens";
import { auditar, autoria, brl, centavos, novoId, transacao, type Aviso } from "./comum";
import { comArquivos, comprovantesPorRef, inserirComprovante, lerArquivos } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { TODAS, comunidadeDaSessao, rota, type Ctx } from "./rotas";

/**
 * CEGs que a sessão pode ver, como subconsulta de ids:
 *   GOM → as da comunidade · JOINER → as das comunidades dela + as em que tem itens · ADMIN → todas.
 */
export function cegsVisiveis(user: AuthUser): { sql: string; binds: unknown[] } {
  if (user.role === "ADMIN") return { sql: `SELECT id FROM cegs`, binds: [] };
  if (user.role === "GOM") {
    return {
      sql: `SELECT id FROM cegs WHERE comunidade_id = ?`,
      binds: [comunidadeDaSessao(user)],
    };
  }
  return {
    sql: `SELECT id FROM cegs WHERE comunidade_id IN
            (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)
          UNION SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?`,
    binds: [user.id, user.id],
  };
}

interface CegRow {
  id: string;
  codigo: string;
  comunidade_id: string;
  tipo: "CEG" | "CAIXA_MERCARI";
  nome: string;
  loja: string;
  prazo: string | null;
  status: CegStatus;
  moeda: CegGOM["moeda"];
  qtd_itens: number;
  qtd_joiners: number;
  atualizado_por_id: string | null;
  atualizado_em: string | null;
  a_nome: string | null;
  a_username: string | null;
}

interface CobrancaRow {
  ceg_id: string;
  frete_total_cents: number;
  taxa_por_joiner_cents: number;
  data: string;
  por_id: string | null;
  p_nome: string | null;
  p_username: string | null;
  joiner_id: string;
  valor_cents: number;
  pago_em: string | null;
}

async function listar({ db, user }: Ctx) {
  const visiveis = cegsVisiveis(user);
  const joinerId = user.role === "JOINER" ? user.id : undefined;
  const [cegs, cobrancas, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT v.*, a.nome AS a_nome, a.username AS a_username FROM vw_cegs v
           LEFT JOIN users a ON a.id = v.atualizado_por_id
          WHERE v.id IN (${visiveis.sql}) ORDER BY v.criado_em DESC, v.codigo DESC`,
      )
      .bind(...visiveis.binds)
      .all<CegRow>(),
    db
      .prepare(
        `SELECT b.*, p.nome AS p_nome, p.username AS p_username, j.joiner_id, j.valor_cents, j.pago_em
           FROM caixa_cobrancas b JOIN caixa_cobranca_joiners j ON j.ceg_id = b.ceg_id
           LEFT JOIN users p ON p.id = b.por_id
          WHERE b.ceg_id IN (${visiveis.sql}) ${joinerId ? "AND j.joiner_id = ?" : ""}`,
      )
      .bind(...visiveis.binds, ...(joinerId ? [joinerId] : []))
      .all<CobrancaRow>(),
    comprovantesPorRef(db, "COBRANCA_CAIXA", visiveis, joinerId),
  ]);

  const porCeg = new Map<string, CobrancaCaixa>();
  for (const r of cobrancas.results) {
    const c = porCeg.get(r.ceg_id) ?? {
      // O total da caixa é da GOM; a joiner só vê a parte dela
      freteTotal: joinerId ? 0 : r.frete_total_cents / 100,
      taxaPorJoiner: r.taxa_por_joiner_cents / 100,
      porJoiner: {},
      data: r.data,
      pagoPor: [],
      comprovantes: {},
      por: autoria(r.por_id, r.p_nome, r.p_username, r.data),
    };
    c.porJoiner[r.joiner_id] = r.valor_cents / 100;
    if (r.pago_em) c.pagoPor!.push(r.joiner_id);
    c.comprovantes![r.joiner_id] = comprovantes.get(`${r.ceg_id}|${r.joiner_id}`) ?? [];
    porCeg.set(r.ceg_id, c);
  }

  return json(
    cegs.results.map((r): CegGOM => ({
      id: r.id,
      codigo: r.codigo,
      comunidadeId: r.comunidade_id,
      nome: r.nome,
      loja: r.loja,
      prazo: r.prazo ?? "",
      status: r.status,
      moeda: r.moeda,
      qtdItens: r.qtd_itens,
      qtdJoiners: r.qtd_joiners,
      ...(r.tipo === "CAIXA_MERCARI" ? { tipo: "CAIXA_MERCARI" as const } : {}),
      cobranca: porCeg.get(r.id),
      atualizadoPor: autoria(r.atualizado_por_id, r.a_nome, r.a_username, r.atualizado_em),
    })),
  );
}

/** CEG da comunidade da GOM logada, ou 404. */
export async function cegDaEquipe({ db, user }: Ctx, id: string) {
  const row = await db
    .prepare(
      `SELECT id, codigo, nome, tipo, status, comunidade_id FROM cegs
        WHERE id = ? AND comunidade_id = ?`,
    )
    .bind(id, comunidadeDaSessao(user))
    .first<{
      id: string;
      codigo: string;
      nome: string;
      tipo: "CEG" | "CAIXA_MERCARI";
      status: CegStatus;
      comunidade_id: string;
    }>();
  if (!row) throw naoEncontrado();
  return row;
}

/** Notifica cada joiner com itens na CEG. */
export const notificarJoinersDaCeg = (db: D1Database, cegId: string, a: Aviso) =>
  db
    .prepare(
      `INSERT INTO notifications (id, user_id, role, type, title, message, link_url)
       SELECT 'ntf_' || lower(hex(randomblob(16))), joiner_id, 'JOINER', ?, ?, ?, ?
         FROM vw_joiners_da_ceg WHERE ceg_id = ?`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null, cegId);

/** INSERT de uma CEG com o próximo código da comunidade ("CEG-009"). */
export const comandoCriarCeg = (
  db: D1Database,
  user: AuthUser,
  c: {
    id: string;
    comunidadeId: string;
    tipo: "CEG" | "CAIXA_MERCARI";
    nome: string;
    loja: string;
    prazo: string;
    status: CegStatus;
    moeda: string;
  },
) =>
  db
    .prepare(
      `INSERT INTO cegs (id, codigo, comunidade_id, tipo, nome, loja, prazo, status, moeda,
                         atualizado_por_id, atualizado_em)
       SELECT ?1, 'CEG-' || printf('%03d', COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0) + 1),
              ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
         FROM cegs WHERE comunidade_id = ?2`,
    )
    .bind(
      c.id,
      c.comunidadeId,
      c.tipo,
      c.nome,
      c.loja,
      c.prazo,
      c.status,
      c.moeda,
      user.id,
      agoraIso(),
    );

const DadosSchema = z.object({
  nome: z.string().trim().min(1, "dê um nome para a CEG.").max(120),
  loja: z.string().trim().max(60).default(""),
  prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "escolha o prazo de encerramento."),
  moeda: z.enum(["KRW", "JPY", "USD", "IDR"]),
  status: z.enum(["ABERTA", "EM_COMPRA", "TRANSITO", "CHEGOU_BR", "FINALIZADA"]),
});

const CriarSchema = DadosSchema.extend({
  itens: z.array(NovoItemSchema).max(300, "itens demais de uma vez.").default([]),
  agenda: AgendaSchema.optional(),
});

/** CEG + itens + agenda em uma transação. */
async function criar({ db, user, request }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const { itens, agenda, ...dados } = await corpo(request, CriarSchema);
  if (agenda && itens.length === 0) {
    throw new ErroHttp(400, "cadastre pelo menos um item para agendar os claims.");
  }
  const repetido = codigoRepetido(itens.map((i) => i.codigo));
  if (repetido) throw new ErroHttp(400, `o código ${repetido} está repetido.`);
  const id = novoId("ceg");
  await db.batch([
    comandoCriarCeg(db, user, { id, comunidadeId, tipo: "CEG", ...dados }),
    ...itens.map((i) => comandoItem(db, user, id, i)),
    ...(agenda ? [comandoAgenda(db, user, id, agenda)] : []),
    auditar(db, user, "CEG", `criou a CEG ${dados.nome} com ${itens.length} item(ns)`, id),
  ]);
  return json({ id }, 201);
}

/** Status da CEG que valem aviso às joiners. */
const AVISO_STATUS: Partial<Record<CegStatus, string>> = {
  EM_COMPRA: "a GOM está fazendo as compras 🛍️",
  TRANSITO: "saiu para o Brasil ✈️",
  CHEGOU_BR: "chegou no Brasil 🇧🇷",
  FINALIZADA: "foi finalizada ✨",
};

async function editar(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const dados = await corpo(
    request,
    DadosSchema.partial().refine((d) => Object.keys(d).length > 0, "nada para alterar."),
  );
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const mudou = dados.status !== undefined && dados.status !== ceg.status;
  if (mudou && ceg.tipo === "CAIXA_MERCARI") {
    throw new ErroHttp(409, "o status da caixa mercari muda pelas ações da fila.");
  }
  const texto = mudou ? AVISO_STATUS[dados.status!] : undefined;
  await db.batch([
    db
      .prepare(
        `UPDATE cegs SET nome = COALESCE(?, nome), loja = COALESCE(?, loja),
                prazo = COALESCE(?, prazo), moeda = COALESCE(?, moeda), status = COALESCE(?, status),
                atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
      )
      .bind(
        dados.nome ?? null,
        dados.loja ?? null,
        dados.prazo ?? null,
        dados.moeda ?? null,
        dados.status ?? null,
        user.id,
        agoraIso(),
        ceg.id,
      ),
    auditar(
      db,
      user,
      "CEG",
      `editou a CEG ${ceg.nome}: ${Object.entries(dados)
        .map(([k, v]) => `${k} “${v}”`)
        .join(", ")}`,
      ceg.id,
    ),
    ...(texto
      ? [
          notificarJoinersDaCeg(db, ceg.id, {
            tipo: "CEG_STATUS",
            titulo: `${dados.nome ?? ceg.nome} ${texto}`,
            mensagem: `status da CEG: ${CEG_STATUS_META[dados.status!].label}.`,
            link: "/cegs",
          }),
        ]
      : []),
  ]);
  return json({ ok: true });
}

// ── Novidades ───────────────────────────────────────────────────────────────

/** GOM: as da comunidade. Joiner: as das CEGs em que tem itens. */
async function novidades({ db, user }: Ctx) {
  const daGom = user.role === "GOM";
  const { results } = await db
    .prepare(
      `SELECT p.id, p.ceg_id, p.tipo, p.texto, p.data, p.por_id, p.autor,
              u.nome AS u_nome, u.username AS u_username
         FROM ceg_posts p LEFT JOIN users u ON u.id = p.por_id
        WHERE p.ceg_id IN (${
          daGom
            ? `SELECT id FROM cegs WHERE comunidade_id = ?`
            : `SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?`
        }) ORDER BY p.data DESC LIMIT 500`,
    )
    .bind(daGom ? comunidadeDaSessao(user) : user.id)
    .all<Record<string, string | null>>();
  return json(
    results.map((p) => ({
      id: p["id"],
      cegId: p["ceg_id"],
      tipo: p["tipo"],
      texto: p["texto"],
      data: p["data"],
      autor: p["u_username"] ?? p["autor"],
      por: autoria(p["por_id"], p["u_nome"], p["u_username"], p["data"]),
    })),
  );
}

/** Título da notificação de cada tipo de postagem. */
const TITULO_POST: Record<CegPostTipo, (ceg: string) => string> = {
  COMUNICADO: (ceg) => `novidade na ${ceg}`,
  AVISO: (ceg) => `aviso na ${ceg}`,
  TAXACAO: (ceg) => `${ceg} foi taxada 🧾`,
  ALFANDEGA: (ceg) => `${ceg} liberada na alfândega ✅`,
};

const PostSchema = z.object({
  tipo: z.enum(["COMUNICADO", "AVISO", "TAXACAO", "ALFANDEGA"]),
  texto: z.string().trim().min(1, "escreva a novidade.").max(2000, "texto longo demais."),
});

async function publicar(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const { tipo, texto } = await corpo(request, PostSchema);
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const id = novoId("post");
  await db.batch([
    db
      .prepare(
        `INSERT INTO ceg_posts (id, ceg_id, tipo, texto, autor, data, por_id) VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(id, ceg.id, tipo, texto, user.username, agoraIso(), user.id),
    auditar(db, user, "NOVIDADE", `publicou ${tipo.toLowerCase()} em ${ceg.nome}`, id),
    notificarJoinersDaCeg(db, ceg.id, {
      tipo: tipo === "TAXACAO" || tipo === "ALFANDEGA" ? "CEG_STATUS" : "CEG_NOVIDADE",
      titulo: TITULO_POST[tipo](ceg.nome),
      mensagem: texto.length > 90 ? `${texto.slice(0, 90)}…` : texto,
      link: "/cegs",
    }),
  ]);
  return json({ id }, 201);
}

async function excluirNovidade({ db, user, params }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const post = await db
    .prepare(
      `SELECT p.id, p.tipo, c.nome FROM ceg_posts p JOIN cegs c ON c.id = p.ceg_id
        WHERE p.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeId)
    .first<{ id: string; tipo: string; nome: string }>();
  if (!post) throw naoEncontrado();
  await db.batch([
    db.prepare(`DELETE FROM ceg_posts WHERE id = ?`).bind(post.id),
    auditar(db, user, "NOVIDADE", `excluiu ${post.tipo.toLowerCase()} de ${post.nome}`, post.id),
  ]);
  return json({ ok: true });
}

// ── Pagamentos da CEG (modal "pagamentos") ──────────────────────────────────

async function pagamentos({ db, user }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const daComunidade = `SELECT p.id FROM ceg_pagamentos p JOIN cegs c ON c.id = p.ceg_id
                         WHERE c.comunidade_id = ?`;
  const [{ results }, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT p.*, j.nome AS j_nome, j.username AS j_username, a.nome AS a_nome,
                a.username AS a_username
           FROM ceg_pagamentos p JOIN users j ON j.id = p.joiner_id
           LEFT JOIN users a ON a.id = p.atualizado_por_id
          WHERE p.id IN (${daComunidade}) ORDER BY j.nome COLLATE NOCASE`,
      )
      .bind(comunidadeId)
      .all<{
        id: string;
        ceg_id: string;
        j_nome: string;
        j_username: string;
        valor_total_cents: number;
        valor_pago_cents: number;
        status: Repasse["status"];
        data_vencimento: string;
        atualizado_por_id: string | null;
        atualizado_em: string | null;
        a_nome: string | null;
        a_username: string | null;
      }>(),
    comprovantesPorRef(db, "CEG_PAGAMENTO", { sql: daComunidade, binds: [comunidadeId] }),
  ]);
  const porCeg: Record<string, Repasse[]> = {};
  for (const r of results) {
    (porCeg[r.ceg_id] ??= []).push({
      id: r.id,
      joinerNome: r.j_nome,
      joinerUsername: r.j_username,
      valorTotal: r.valor_total_cents / 100,
      valorPago: r.valor_pago_cents / 100,
      status: r.status,
      dataVencimento: r.data_vencimento,
      comprovantes: comprovantes.get(r.id) ?? [],
      atualizadoPor: autoria(r.atualizado_por_id, r.a_nome, r.a_username, r.atualizado_em),
    });
  }
  return json(porCeg);
}

/** Multipart: `valor` (reais) + `arquivo`. O valor pago nunca passa do total. */
async function registrarPagamento(ctx: Ctx) {
  const { db, env, user, request, params } = ctx;
  const p = await db
    .prepare(
      `SELECT p.id, p.joiner_id, p.valor_total_cents, p.valor_pago_cents, c.comunidade_id,
              c.nome, j.username
         FROM ceg_pagamentos p JOIN cegs c ON c.id = p.ceg_id JOIN users j ON j.id = p.joiner_id
        WHERE p.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{
      id: string;
      joiner_id: string;
      valor_total_cents: number;
      valor_pago_cents: number;
      comunidade_id: string;
      nome: string;
      username: string;
    }>();
  if (!p) throw naoEncontrado();
  const { arquivos, campos } = await lerArquivos(request);
  const valor = centavos(Number(campos["valor"]));
  if (!(valor > 0)) throw new ErroHttp(400, "informe o valor recebido.");
  if (valor > p.valor_total_cents - p.valor_pago_cents) {
    throw new ErroHttp(400, "o valor passa do que falta pagar.");
  }
  if (!arquivos[0]) throw new ErroHttp(400, "anexe o comprovante do pagamento.");
  const id = novoId("cmp");
  const chave = `comprovantes/${p.comunidade_id}/${id}`;
  await comArquivos(env, [{ chave, arquivo: arquivos[0] }], () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM ceg_pagamentos WHERE id = ? AND valor_pago_cents = ?)`,
        binds: [p.id, p.valor_pago_cents],
      },
      "este pagamento acabou de ser alterado. confira e tente de novo.",
      [
        db
          .prepare(
            `UPDATE ceg_pagamentos SET valor_pago_cents = valor_pago_cents + ?1,
                    status = CASE WHEN valor_pago_cents + ?1 >= valor_total_cents
                                  THEN 'PAGO' ELSE 'PARCIAL' END,
                    atualizado_por_id = ?2, atualizado_em = ?3 WHERE id = ?4`,
          )
          .bind(valor, user.id, agoraIso(), p.id),
        inserirComprovante(ctx, {
          id,
          chave,
          contexto: "CEG_PAGAMENTO",
          refId: p.id,
          joinerId: p.joiner_id,
          arquivo: arquivos[0],
        }),
        auditar(
          db,
          user,
          "PAGAMENTO",
          `registrou ${brl(valor)} de ${p.username} em ${p.nome}`,
          p.id,
        ),
      ],
    ),
  );
  return json({ ok: true });
}

export const rotasCegs = [
  rota("GET", "/api/cegs", TODAS, listar),
  rota("POST", "/api/cegs", ["GOM"], criar),
  rota("PATCH", "/api/cegs/:id", ["GOM"], editar),
  rota("GET", "/api/novidades", ["GOM", "JOINER"], novidades),
  rota("POST", "/api/cegs/:id/novidades", ["GOM"], publicar),
  rota("DELETE", "/api/novidades/:id", ["GOM"], excluirNovidade),
  rota("GET", "/api/ceg-pagamentos", ["GOM"], pagamentos),
  rota("POST", "/api/ceg-pagamentos/:id/registrar", ["GOM"], registrarPagamento),
];
