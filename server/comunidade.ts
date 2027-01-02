/** Comunidade: dados, equipe, joiners e taxas da GOM logada; comunidades da joiner. */

import { z } from "zod";
import { idadeDe, telefoneValido, type AuthUser } from "../src/app/lib/auth";
import type {
  Comunidade,
  ComunidadeDaConta,
  MembroComunidade,
} from "../src/app/lib/comunidade-types";
import {
  ITEM_META,
  type ConfigTaxasGOM,
  type HistoricoPedido,
  type ItemKey,
  type JoinerResumo,
} from "../src/app/lib/gom-types";
import {
  PIX_CIDADE_MAX,
  PIX_NOME_MAX,
  normalizarChave,
  textoPix,
  type TipoChavePix,
} from "../src/app/lib/pix";
import { auditar, autoria, avatarSql, novoId, urlDaLogo } from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { CONFIG_TAXAS_DEFAULT, MINIMO_PARA_SET } from "./pricing-engine";
import { comunidadesDaJoiner, equipesDaConta } from "./auth/usuario";
import { comunidadeAtiva, comunidadeDaSessao, rota, type Ctx } from "./rotas";

/** Débito em aberto há mais que isso deixa a joiner "inadimplente". */
const DIAS_INADIMPLENCIA = 15;

/** Ações exclusivas da dona: a admin da comunidade recebe 403. */
export function comunidadeDaDona(user: AuthUser): string {
  const id = comunidadeDaSessao(user);
  if (user.papel !== "DONA") throw new ErroHttp(403, "só quem criou a comunidade pode fazer isso.");
  return id;
}

/** Comunidade ativa da joiner; null se ela não participa (nunca entrou ou já saiu). */
export async function comunidadeDaJoiner(db: D1Database, user: AuthUser): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT comunidade_id AS id FROM comunidade_joiners WHERE joiner_id = ? AND comunidade_id = ?`,
    )
    .bind(user.id, comunidadeAtiva(user))
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** A joiner participa da comunidade? Senão, 404 (não revela se a conta existe). */
export async function exigirJoiner(db: D1Database, joinerId: string, comunidadeId: string) {
  const row = await db
    .prepare(
      `SELECT u.id, u.nome, u.username, u.telefone FROM users u
         JOIN comunidade_joiners p ON p.joiner_id = u.id
        WHERE u.id = ? AND p.comunidade_id = ?`,
    )
    .bind(joinerId, comunidadeId)
    .first<{ id: string; nome: string; username: string; telefone: string | null }>();
  if (!row) throw naoEncontrado();
  return row;
}

// ── Dados e equipe ──────────────────────────────────────────────────────────

async function ver({ db, user }: Ctx) {
  const id = comunidadeDaSessao(user);
  const [com, membros] = await Promise.all([
    db
      .prepare(
        `SELECT c.*, a.nome AS a_nome, a.username AS a_username,
                r.nome AS r_nome, r.username AS r_username FROM comunidades c
           LEFT JOIN users a ON a.id = c.atualizado_por_id
           LEFT JOIN users r ON r.id = c.recebimento_por_id WHERE c.id = ?`,
      )
      .bind(id)
      .first<Record<string, string | null>>(),
    db
      .prepare(
        `SELECT m.id, m.user_id, m.email, m.papel, m.adicionado_em, m.ultimo_acesso,
                COALESCE(u.nome, m.nome) AS nome, COALESCE(u.username, m.username) AS username,
                ${avatarSql("u")} AS avatar, m.adicionado_por_id, a.nome AS a_nome,
                a.username AS a_username
           FROM comunidade_membros m LEFT JOIN users u ON u.id = m.user_id
           LEFT JOIN users a ON a.id = m.adicionado_por_id
          WHERE m.comunidade_id = ? AND u.role = 'GOM'`,
      )
      .bind(id)
      .all<Record<string, string | null>>(),
  ]);
  if (!com) throw naoEncontrado();
  const comunidade: Comunidade = {
    id,
    nome: com["nome"]!,
    instagram: com["instagram"] ?? undefined,
    logoUrl: urlDaLogo(com["logo_key"]),
    gomId: com["gom_id"]!,
    codigoEntrada: com["codigo_entrada"] ?? undefined,
    trancada: !!Number(com["trancada"]),
    // Só quem é responsável chama gente para a equipe
    codigoEquipe: user.papel === "DONA" ? (com["codigo_equipe"] ?? undefined) : undefined,
    criadaEm: com["criada_em"]!,
    atualizadoPor: autoria(
      com["atualizado_por_id"],
      com["a_nome"],
      com["a_username"],
      com["atualizado_em"],
    ),
    recebimento: {
      pix: com["pix_chave"]
        ? {
            tipo: com["pix_tipo"] as TipoChavePix,
            chave: com["pix_chave"],
            nome: com["pix_nome"]!,
            cidade: com["pix_cidade"]!,
          }
        : null,
      whatsapp: com["whatsapp"] ?? "",
      por: autoria(
        com["recebimento_por_id"],
        com["r_nome"],
        com["r_username"],
        com["recebimento_em"],
      ),
    },
  };
  return json({
    comunidade,
    membros: membros.results.map((m): MembroComunidade => ({
      id: m["id"]!,
      userId: m["user_id"]!,
      comunidadeId: id,
      nome: m["nome"]!,
      email: m["email"]!,
      username: m["username"]!,
      avatarUrl: m["avatar"] ?? undefined,
      papel: m["papel"] as MembroComunidade["papel"],
      adicionadoEm: m["adicionado_em"]!,
      ultimoAcesso: m["ultimo_acesso"] ?? undefined,
      adicionadoPor: autoria(
        m["adicionado_por_id"],
        m["a_nome"],
        m["a_username"],
        m["adicionado_em"],
      ),
    })),
  });
}

export const arroba = (s: string) => {
  const limpo = s.replace(/^@+/, "").replace(/\s+/g, "");
  return limpo ? `@${limpo}` : "";
};

const EditarSchema = z.object({
  nome: z.string().trim().min(1, "informe o nome da comunidade.").max(80),
  instagram: z.string().trim().max(60).default("").transform(arroba),
});

async function editar({ db, user, request }: Ctx) {
  const id = comunidadeDaDona(user);
  const { nome, instagram } = await corpo(request, EditarSchema);
  await db.batch([
    db
      .prepare(
        `UPDATE comunidades SET nome = ?, instagram = ?, atualizado_por_id = ?, atualizado_em = ?
          WHERE id = ?`,
      )
      .bind(nome, instagram || null, user.id, agoraIso(), id),
    auditar(db, user, "COMUNIDADE", "editou os dados da comunidade", id),
  ]);
  return json({ ok: true });
}

const TIPOS = ["CPF", "CNPJ", "CELULAR", "EMAIL", "ALEATORIA"] as const satisfies TipoChavePix[];

const RecebimentoSchema = z.object({
  pix: z
    .object({
      tipo: z.enum(TIPOS),
      chave: z.string().max(120),
      nome: z.string().max(100),
      cidade: z.string().max(100),
    })
    .transform((p, ctx) => {
      const chave = normalizarChave(p.tipo, p.chave);
      const nome = textoPix(p.nome, PIX_NOME_MAX);
      const cidade = textoPix(p.cidade, PIX_CIDADE_MAX);
      const falta = !chave
        ? "a chave Pix não é válida para o tipo escolhido."
        : !nome
          ? "informe o nome de quem recebe."
          : !cidade
            ? "informe a cidade de quem recebe."
            : null;
      if (falta) ctx.addIssue({ code: "custom", message: falta });
      return { tipo: p.tipo, chave: chave ?? "", nome, cidade };
    })
    .nullable(),
  whatsapp: z
    .string()
    .trim()
    .max(30)
    .refine((s) => !s || telefoneValido(s), "informe o WhatsApp com DDD."),
});

/** Só quem é responsável muda para onde vai o dinheiro. */
async function salvarRecebimento({ db, user, request }: Ctx) {
  const id = comunidadeDaDona(user);
  const { pix, whatsapp } = await corpo(request, RecebimentoSchema);
  await db.batch([
    db
      .prepare(
        `UPDATE comunidades SET pix_tipo = ?, pix_chave = ?, pix_nome = ?, pix_cidade = ?,
                whatsapp = ?, recebimento_por_id = ?, recebimento_em = ? WHERE id = ?`,
      )
      .bind(
        pix?.tipo ?? null,
        pix?.chave ?? null,
        pix?.nome ?? null,
        pix?.cidade ?? null,
        whatsapp || null,
        user.id,
        agoraIso(),
        id,
      ),
    auditar(db, user, "COMUNIDADE", "mudou os dados de recebimento", id),
  ]);
  return json({ ok: true });
}

const SEM_EQUIPE = `NOT EXISTS (SELECT 1 FROM comunidade_membros WHERE user_id = ?1)`;

/**
 * Tira a admin da equipe na hora; as outras comunidades dela, como equipe ou joiner, continuam, e
 * também a participação como joiner nesta. A dona não pode ser removida.
 */
async function removerAdmin({ db, user, params }: Ctx) {
  const comunidadeId = comunidadeDaDona(user);
  const m = await db
    .prepare(
      `SELECT m.id, m.user_id, u.username FROM comunidade_membros m
         LEFT JOIN users u ON u.id = m.user_id
        WHERE m.id = ? AND m.comunidade_id = ? AND m.papel = 'ADMIN'`,
    )
    .bind(params["id"], comunidadeId)
    .first<{ id: string; user_id: string | null; username: string | null }>();
  if (!m) throw naoEncontrado();
  await db.batch([
    db.prepare(`DELETE FROM comunidade_membros WHERE id = ?`).bind(m.id),
    db
      .prepare(`UPDATE users SET role = 'JOINER' WHERE id = ?1 AND role = 'GOM' AND ${SEM_EQUIPE}`)
      .bind(m.user_id),
    // Pelo @, que a exclusão da conta sabe trocar; o nome ficaria para trás
    auditar(
      db,
      user,
      "COMUNIDADE",
      `removeu ${m.username ?? "um convite"} da equipe de admins`,
      m.id,
    ),
  ]);
  return json({ ok: true });
}

// ── Joiners ─────────────────────────────────────────────────────────────────

async function joiners({ db, user }: Ctx) {
  const id = comunidadeDaSessao(user);
  const limite = new Date(Date.now() - DIAS_INADIMPLENCIA * 86_400_000).toISOString();
  const { results } = await db
    .prepare(
      `SELECT u.id, u.nome, u.username, u.telefone, u.nascimento, ${avatarSql("u")} AS avatar,
              p.joiner_id IN (SELECT m.user_id FROM comunidade_membros m
                WHERE m.comunidade_id = ?1 AND m.status = 'ATIVO' AND u.role = 'GOM') AS da_equipe,
              COALESCE(c.total, 0) AS total, COALESCE(c.ativos, 0) AS ativos,
              COALESCE(c.pago, 0) AS pago, c.ultimo,
              COALESCE(d.fretes, 0) AS fretes, COALESCE(d.valor_fretes, 0) AS valor_fretes, d.desde
         FROM comunidade_joiners p JOIN users u ON u.id = p.joiner_id
         LEFT JOIN (SELECT joiner_id, COUNT(*) AS total, SUM(ativo) AS ativos,
                           SUM(CASE WHEN pago THEN valor_cents ELSE 0 END) AS pago,
                           MAX(data) AS ultimo
                      FROM vw_compras WHERE comunidade_id = ?1 GROUP BY joiner_id) c
                ON c.joiner_id = u.id
         LEFT JOIN (SELECT joiner_id,
                           COUNT(DISTINCT CASE WHEN tipo <> 'ITEM' THEN ref_id END) AS fretes,
                           SUM(CASE WHEN tipo <> 'ITEM' THEN valor_cents ELSE 0 END) AS valor_fretes,
                           MIN(desde) AS desde
                      FROM vw_debitos WHERE comunidade_id = ?1 GROUP BY joiner_id) d
                ON d.joiner_id = u.id
        WHERE p.comunidade_id = ?1 AND u.status = 'ATIVO' AND u.onboarding_ok = 1
        ORDER BY u.nome COLLATE NOCASE`,
    )
    .bind(id)
    .all<{
      id: string;
      nome: string;
      username: string;
      telefone: string | null;
      nascimento: string | null;
      avatar: string | null;
      da_equipe: number;
      total: number;
      ativos: number;
      pago: number;
      ultimo: string | null;
      fretes: number;
      valor_fretes: number;
      desde: string | null;
    }>();
  return json(
    results.map((r): JoinerResumo => ({
      id: r.id,
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar ?? undefined,
      telefone: r.telefone ?? undefined,
      idade: idadeDe(r.nascimento) ?? undefined,
      daEquipe: !!r.da_equipe,
      pedidosTotais: r.total,
      pedidosAtivos: r.ativos,
      valorTotalComprado: r.pago / 100,
      fretesPendentes: r.fretes,
      valorFretesPendentes: r.valor_fretes / 100,
      statusConta: !r.desde ? "EM_DIA" : r.desde < limite ? "INADIMPLENTE" : "PENDENTE",
      ultimoPedido: r.ultimo ?? undefined,
    })),
  );
}

/** "2x photocard · 1x álbum" a partir de um JSON {item_key: quantidade}. */
export const resumoDosItens = (itens: string | null): string =>
  Object.entries(JSON.parse(itens ?? "{}") as Record<ItemKey, number>)
    .map(([k, q]) => `${q}× ${ITEM_META[k as ItemKey]?.label ?? k}`)
    .join(" · ") || "pedido mercari";

/** Subconsulta com os itens do pedido mercari em JSON. */
export const itensJson = (pedidoId: string) =>
  `(SELECT json_group_object(item_key, quantidade) FROM pedido_mercari_itens WHERE pedido_id = ${pedidoId})`;

async function historico({ db, user, params }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const joiner = await exigirJoiner(db, params["id"], comunidadeId);
  const { results } = await db
    .prepare(
      `SELECT v.*, CASE WHEN v.origem = 'MERCARI' THEN ${itensJson("v.id")} END AS itens
         FROM vw_compras v WHERE v.comunidade_id = ? AND v.joiner_id = ?
        ORDER BY v.data DESC LIMIT 200`,
    )
    .bind(comunidadeId, joiner.id)
    .all<{
      id: string;
      origem: string;
      descricao: string | null;
      itens: string | null;
      valor_cents: number;
      status: string;
      data: string;
      forma_pagamento: "pix" | "cartao";
      parcelas: number;
    }>();
  return json(
    results.map((r): HistoricoPedido => ({
      id: r.id,
      descricao: r.descricao ?? resumoDosItens(r.itens),
      valorBrl: r.valor_cents / 100,
      // Item de claim só tem pagamento: usa as etapas equivalentes da fila
      status: (r.origem === "CLAIM"
        ? r.status === "PAGO"
          ? "PAGO"
          : "AGUARDANDO_PAGAMENTO"
        : r.status) as HistoricoPedido["status"],
      dataSolicitacao: r.data,
      formaPagamento: r.forma_pagamento,
      parcelas: r.parcelas,
    })),
  );
}

/**
 * GET /api/minhas-comunidades: as que a conta pode abrir, com o papel dela e o que cada uma espera.
 * Na equipe: claims, envios e pedidos de entrada. Como joiner: pagamentos sem comprovante e
 * mensagens não lidas.
 */
async function minhas({ db, user }: Ctx) {
  const [equipes, joiner] = await db.batch<
    Omit<ComunidadeDaConta, "ativa" | "logoUrl"> & { logo_key: string | null }
  >([
    db
      .prepare(
        `SELECT c.id, c.nome, c.logo_key, m.papel, 1 AS participa,
                (SELECT COUNT(*) FROM claims k JOIN cegs g ON g.id = k.ceg_id
                  WHERE g.comunidade_id = c.id AND k.status = 'PENDENTE')
              + (SELECT COUNT(*) FROM envios e WHERE e.comunidade_id = c.id
                    AND (e.status IN ('PENDENTE','AGUARDANDO') OR (e.status = 'COTACAO_ENVIADA'
                      AND EXISTS (SELECT 1 FROM comprovantes x
                                   WHERE x.contexto = 'ENVIO' AND x.ref_id = e.id))))
              + (SELECT COUNT(*) FROM comunidade_pedidos p JOIN users u ON u.id = p.joiner_id
                  WHERE p.comunidade_id = c.id AND p.status = 'PENDENTE' AND u.status = 'ATIVO'
                    AND (p.papel = 'JOINER' OR m.papel = 'DONA'))
                AS pendencias
           FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
          WHERE m.user_id = ?1 AND c.id IN (${equipesDaConta("?1")})`,
      )
      .bind(user.id),
    db
      .prepare(
        `SELECT c.id, c.nome, c.logo_key, 'JOINER' AS papel,
                p.joiner_id IS NOT NULL AS participa,
                (SELECT COUNT(DISTINCT d.origem || d.ref_id) FROM vw_debitos d
                  WHERE d.joiner_id = ?1 AND d.comunidade_id = c.id
                    AND NOT EXISTS (SELECT 1 FROM comprovantes k
                                     WHERE k.ref_id = d.ref_id AND k.joiner_id = ?1))
              + (SELECT COUNT(*) FROM mensagens m JOIN conversas v ON v.id = m.conversa_id
                  WHERE v.comunidade_id = c.id AND v.joiner_id = ?1
                    AND m.lida_em IS NULL AND m.autor_id <> ?1) AS pendencias
           FROM comunidades c
           LEFT JOIN comunidade_joiners p ON p.comunidade_id = c.id AND p.joiner_id = ?1
          WHERE c.id IN (${comunidadesDaJoiner("?1")})`,
      )
      .bind(user.id),
  ]);
  return json(
    [...equipes.results, ...joiner.results]
      // Na mesma comunidade, a equipe vem antes das compras
      .sort(
        (a, b) =>
          a.nome.localeCompare(b.nome, "pt-BR") ||
          a.id.localeCompare(b.id) ||
          Number(a.papel === "JOINER") - Number(b.papel === "JOINER"),
      )
      .map(({ logo_key, ...r }): ComunidadeDaConta => ({
        ...r,
        logoUrl: urlDaLogo(logo_key),
        participa: !!r.participa,
        ativa: r.id === user.comunidadeId && (r.papel === "JOINER") === (user.role === "JOINER"),
      })),
  );
}

// ── Taxas ───────────────────────────────────────────────────────────────────

/** Taxas da comunidade; sem configuração salva, valem as padrão. */
export async function taxasDaComunidade(
  db: D1Database,
  comunidadeId: string | null,
): Promise<ConfigTaxasGOM> {
  if (!comunidadeId) return CONFIG_TAXAS_DEFAULT;
  const [cfg, markups] = await Promise.all([
    db.prepare(`SELECT * FROM config_taxas WHERE comunidade_id = ?`).bind(comunidadeId).first<{
      spread_wise: number;
      taxa_idr_brl: number;
      fator_idr_jpy: number;
      acrescimo_base_jpy: number;
    }>(),
    db
      .prepare(`SELECT item_key, markup_cents FROM config_markup_itens WHERE comunidade_id = ?`)
      .bind(comunidadeId)
      .all<{ item_key: ItemKey; markup_cents: number }>(),
  ]);
  if (!cfg) return CONFIG_TAXAS_DEFAULT;
  return {
    spreadWise: cfg.spread_wise,
    taxaIdrBrl: cfg.taxa_idr_brl,
    fatorIdrJpy: cfg.fator_idr_jpy,
    acrescimoBaseJpy: cfg.acrescimo_base_jpy,
    markupItens: {
      ...CONFIG_TAXAS_DEFAULT.markupItens,
      ...Object.fromEntries(markups.results.map((m) => [m.item_key, m.markup_cents / 100])),
    },
  };
}

async function verTaxas({ db, user }: Ctx) {
  return json({
    config: await taxasDaComunidade(db, comunidadeDaSessao(user)),
    padrao: CONFIG_TAXAS_DEFAULT,
    minimoParaSet: MINIMO_PARA_SET,
  });
}

const markup = z.number().min(0).max(10_000);
const TaxasSchema = z.object({
  spreadWise: z.number().min(0).max(100),
  taxaIdrBrl: z.number().positive("informe a taxa IDR → BRL.").max(1),
  fatorIdrJpy: z.number().positive("informe o fator JPY → IDR.").max(100_000),
  acrescimoBaseJpy: z.number().int("use um valor inteiro em iene.").min(0).max(1_000_000),
  markupItens: z.object({
    photocard: markup,
    postcard: markup,
    adesivo: markup,
    pequeno: markup,
    pelucia_pequena: markup,
    album: markup,
    grande: markup,
  }),
});

async function salvarTaxas({ db, user, request }: Ctx) {
  const id = comunidadeDaSessao(user);
  const c = await corpo(request, TaxasSchema);
  await db.batch([
    db
      .prepare(
        `INSERT INTO config_taxas (comunidade_id, spread_wise, taxa_idr_brl, fator_idr_jpy,
           acrescimo_base_jpy, atualizado_por_id, atualizado_em) VALUES (?1,?2,?3,?4,?5,?6,?7)
         ON CONFLICT (comunidade_id) DO UPDATE SET spread_wise = ?2, taxa_idr_brl = ?3,
           fator_idr_jpy = ?4, acrescimo_base_jpy = ?5, atualizado_por_id = ?6, atualizado_em = ?7`,
      )
      .bind(id, c.spreadWise, c.taxaIdrBrl, c.fatorIdrJpy, c.acrescimoBaseJpy, user.id, agoraIso()),
    ...Object.entries(c.markupItens).map(([k, v]) =>
      db
        .prepare(
          `INSERT INTO config_markup_itens (comunidade_id, item_key, markup_cents) VALUES (?1,?2,?3)
           ON CONFLICT (comunidade_id, item_key) DO UPDATE SET markup_cents = ?3`,
        )
        .bind(id, k, Math.round(v * 100)),
    ),
    auditar(db, user, "TAXAS", "salvou a configuração de taxas e câmbio", id),
  ]);
  return json({ ok: true });
}

export const rotasComunidade = [
  rota("GET", "/api/comunidade", ["GOM"], ver),
  rota("PATCH", "/api/comunidade", ["GOM"], editar),
  rota("PUT", "/api/comunidade/recebimento", ["GOM"], salvarRecebimento),
  rota("DELETE", "/api/comunidade/membros/:id", ["GOM"], removerAdmin),
  rota("GET", "/api/comunidade/joiners", ["GOM"], joiners),
  rota("GET", "/api/comunidade/joiners/:id/historico", ["GOM"], historico),
  rota("GET", "/api/comunidade/taxas", ["GOM"], verTaxas),
  rota("PUT", "/api/comunidade/taxas", ["GOM"], salvarTaxas),
  rota("GET", "/api/minhas-comunidades", ["GOM", "JOINER"], minhas),
];
