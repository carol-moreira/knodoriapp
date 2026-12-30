/** Banco de itens da comunidade, inventário das CEGs e agenda dos claims. */

import { z } from "zod";
import type { AuthUser } from "../src/app/lib/auth";
import {
  AVULSO_EM_VENDA,
  CEG_STATUS_META,
  STATUS_AVULSO,
  type AvulsoStatus,
} from "../src/app/lib/ceg-status";
import { MAX_ITENS_POR_VEZ } from "../src/app/lib/colar-lista";
import { MAX_TAG, MAX_TAGS, juntarTags } from "../src/app/lib/tags";
import type { ItemBanco } from "../src/app/lib/banco-itens-types";
import {
  auditar,
  autoria,
  brl,
  centavos,
  dataHora,
  notificar,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import {
  ETAPA_AVULSO,
  NA_VITRINE,
  avulsoComClaim,
  etapaAoSair,
  soltarAvulsos,
  urlDaFoto,
} from "./avulsos";
import { cegDaEquipe } from "./cegs";
import { comArquivos, servirArquivo } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

export const dinheiro = z
  .number({ error: "informe um valor maior que zero." })
  .min(0.01, "informe um valor maior que zero.")
  .max(1_000_000, "valor alto demais.");
const codigo = z
  .string()
  .trim()
  .min(1, "preencha código e nome.")
  .max(20, "código longo demais.")
  .regex(/^\S+$/, "o código não pode ter espaços.");
const nome = z.string().trim().min(1, "preencha código e nome.").max(200, "nome longo demais.");

export const categoria = z.enum([
  "photocard",
  "postcard",
  "adesivo",
  "pequeno",
  "pelucia_pequena",
  "album",
  "grande",
]);

/** Tags da CEG ou do item, normalizadas e sem repetir. */
export const TagsSchema = z
  .array(z.string().max(200))
  .max(100)
  .transform((t) => juntarTags(t))
  .refine((t) => t.length <= MAX_TAGS, `são até ${MAX_TAGS} tags.`)
  .refine((t) => t.every((x) => x.length <= MAX_TAG), `cada tag tem até ${MAX_TAG} letras.`);

// ── Banco de itens ──────────────────────────────────────────────────────────

const BancoSchema = z.object({
  nome: z.string().trim().min(1, "dê um nome para o item.").max(200, "nome longo demais."),
  valor: dinheiro,
  categoria: categoria.optional(),
  notas: z.string().trim().max(1000).optional(),
  naVitrine: z.boolean().default(true),
  /** Status como avulso. Ausente: novo item fica disponível; na edição, fica como está. */
  etapa: z.enum(STATUS_AVULSO).optional(),
  tags: TagsSchema.optional(),
});

async function listarBanco({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT b.*, ${ETAPA_AVULSO} AS etapa_atual, u.nome AS u_nome, u.username AS u_username
         FROM itens_banco b
         LEFT JOIN ceg_items i ON i.banco_id = b.id LEFT JOIN cegs c ON c.id = i.ceg_id
         LEFT JOIN users u ON u.id = b.atualizado_por_id
        WHERE b.comunidade_id = ? ORDER BY b.criado_em DESC, b.codigo DESC`,
    )
    .bind(comunidadeDaSessao(user))
    .all<{
      id: string;
      codigo: string;
      comunidade_id: string;
      nome: string;
      valor_cents: number;
      categoria: ItemBanco["categoria"] | null;
      notas: string | null;
      foto_key: string | null;
      na_vitrine: number;
      etapa_atual: AvulsoStatus;
      tags: string;
      criado_em: string;
      atualizado_por_id: string | null;
      atualizado_em: string | null;
      u_nome: string | null;
      u_username: string | null;
    }>();
  return json(
    results.map((r): ItemBanco => ({
      id: r.id,
      codigo: r.codigo,
      comunidadeId: r.comunidade_id,
      nome: r.nome,
      valor: r.valor_cents / 100,
      categoria: r.categoria ?? undefined,
      notas: r.notas ?? undefined,
      foto: urlDaFoto(r.id, r.foto_key),
      naVitrine: !!r.na_vitrine,
      etapa: r.etapa_atual,
      tags: JSON.parse(r.tags) as string[],
      criadoEm: r.criado_em,
      atualizadoPor: autoria(r.atualizado_por_id, r.u_nome, r.u_username, r.atualizado_em),
    })),
  );
}

/** Itens novos no banco, todos ou nenhum, na ordem recebida: códigos ITM-… em sequência. */
async function cadastrarNoBanco({ db, user }: Ctx, novos: z.infer<typeof BancoSchema>[]) {
  const comunidadeId = comunidadeDaSessao(user);
  const itens = novos.map((d) => ({ ...d, id: novoId("bi") }));
  const [, r] = await db.batch<{ id: string; codigo: string; nome: string }>([
    db
      .prepare(
        `INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria, notas,
                                  atualizado_por_id, atualizado_em, na_vitrine, etapa, tags)
         SELECT value ->> 'id',
                'ITM-' || printf('%04d', key + 1 + (SELECT COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0)
                                                      FROM itens_banco WHERE comunidade_id = ?1)),
                ?1, value ->> 'nome', value ->> 'cents', value ->> 'categoria', value ->> 'notas',
                ?2, ?3, value ->> 'naVitrine', value ->> 'etapa', value ->> 'tags'
           FROM json_each(?4)`,
      )
      .bind(
        comunidadeId,
        user.id,
        agoraIso(),
        JSON.stringify(
          itens.map((d) => ({
            id: d.id,
            nome: d.nome,
            cents: centavos(d.valor),
            categoria: d.categoria ?? null,
            notas: d.notas || null,
            naVitrine: d.naVitrine ? 1 : 0,
            etapa: d.etapa ?? "DISPONIVEL",
            tags: JSON.stringify(d.tags ?? []),
          })),
        ),
      ),
    db
      .prepare(
        `SELECT b.id, b.codigo, b.nome FROM json_each(?) j JOIN itens_banco b ON b.id = j.value
          ORDER BY j.key`,
      )
      .bind(JSON.stringify(itens.map((i) => i.id))),
    ...itens.map((d) =>
      auditar(db, user, "ITEM", `cadastrou no banco ${d.nome} por ${brl(centavos(d.valor))}`, d.id),
    ),
  ]);
  return r.results;
}

async function criarBanco(ctx: Ctx) {
  const [item] = await cadastrarNoBanco(ctx, [await corpo(ctx.request, BancoSchema)]);
  return json(item, 201);
}

const LoteSchema = z
  .array(BancoSchema)
  .min(1, "preencha pelo menos um item.")
  .max(MAX_ITENS_POR_VEZ, "itens demais de uma vez.");

async function criarBancoEmLote(ctx: Ctx) {
  return json(await cadastrarNoBanco(ctx, await corpo(ctx.request, LoteSchema)), 201);
}

async function itemDoBanco({ db, user, params }: Ctx) {
  const row = await db
    .prepare(
      `SELECT b.id, b.codigo, b.nome, b.foto_key, ${ETAPA_AVULSO} AS etapa,
              COALESCE(c.avulsos = 1 AND i.pagamento = 'PAGO', 0) AS pago
         FROM itens_banco b
         LEFT JOIN ceg_items i ON i.banco_id = b.id LEFT JOIN cegs c ON c.id = i.ceg_id
        WHERE b.id = ? AND b.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{
      id: string;
      codigo: string;
      nome: string;
      foto_key: string | null;
      etapa: AvulsoStatus;
      pago: number;
    }>();
  if (!row) throw naoEncontrado();
  return row;
}

/** Status do avulso que valem aviso para quem ficou com ele. */
const AVISO_AVULSO: Partial<Record<AvulsoStatus, string>> = {
  TRANSITO_WH: "está a caminho da warehouse",
  CHEGOU_WH: "chegou na warehouse",
  TRANSITO_BR: "saiu para o Brasil",
  CHEGOU_BR: "chegou no Brasil",
  TRANSITO_GOM: "está a caminho da comunidade",
  CHEGOU_GOM: "chegou na comunidade",
  ENVIOS: "já pode ser enviado",
};

/** Quem é responsável não recebe avisos de joiner na própria comunidade. */
const avisarDonaDoAvulso = (db: D1Database, bancoId: string, titulo: string, etapa: AvulsoStatus) =>
  db
    .prepare(
      `INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
       SELECT 'ntf_' || lower(hex(randomblob(16))), k.joiner_id, 'JOINER', 'CEG_STATUS', ?, ?, ?,
              c.comunidade_id
         FROM ceg_items i JOIN claims k ON k.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
         JOIN comunidades m ON m.id = c.comunidade_id
        WHERE i.banco_id = ? AND c.avulsos = 1 AND i.status = 'CONFIRMADO' AND i.abandonado = 0
          AND k.joiner_id <> m.gom_id`,
    )
    .bind(
      titulo,
      `status do item: ${CEG_STATUS_META[etapa].label}.`,
      etapa === "ENVIOS" ? "/envios" : "/compras",
      bancoId,
    );

/**
 * Não mexe nos itens já atrelados: cada CEG tem o seu valor. O avulso acompanha o banco, e o valor
 * dele não muda com claim ativo.
 */
async function editarBanco(ctx: Ctx) {
  const { db, user, request } = ctx;
  const d = await corpo(request, BancoSchema);
  const item = await itemDoBanco(ctx);
  const cents = centavos(d.valor);
  // Igual ao atual não grava: o "reservado" de um claim não pode virar reserva da equipe
  const etapa = d.etapa === item.etapa ? undefined : d.etapa;
  if (etapa && item.pago && AVULSO_EM_VENDA.includes(etapa)) {
    throw new ErroHttp(409, "este item já está pago e não volta para a venda.");
  }
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM itens_banco b
              WHERE b.id = ? AND (b.valor_cents = ? OR NOT ${avulsoComClaim("b.id")}))`,
      binds: [item.id, cents],
    },
    "este item tem claim na vitrine: o valor não muda mais.",
    [
      db
        .prepare(
          `UPDATE itens_banco SET nome = ?, valor_cents = ?, categoria = ?, notas = ?,
                  na_vitrine = ?, etapa = COALESCE(?, etapa), tags = COALESCE(?, tags), atualizado_por_id = ?, atualizado_em = ?
            WHERE id = ?`,
        )
        .bind(
          d.nome,
          cents,
          d.categoria ?? null,
          d.notas || null,
          d.naVitrine ? 1 : 0,
          etapa ?? null,
          d.tags ? JSON.stringify(d.tags) : null,
          user.id,
          agoraIso(),
          item.id,
        ),
      db
        .prepare(
          `UPDATE ceg_items SET nome = ?, valor_cents = ?
            WHERE banco_id = ? AND ceg_id IN (SELECT id FROM cegs WHERE avulsos = 1)`,
        )
        .bind(d.nome, cents, item.id),
      auditar(db, user, "ITEM", `editou o item ${item.codigo} do banco`, item.id),
      ...(etapa && AVISO_AVULSO[etapa]
        ? [avisarDonaDoAvulso(db, item.id, `${d.nome} ${AVISO_AVULSO[etapa]}`, etapa)]
        : []),
    ],
  );
  return json({ ok: true });
}

async function excluirBanco(ctx: Ctx) {
  const { db, env, user } = ctx;
  const item = await itemDoBanco(ctx);
  await transacao(
    db,
    {
      sql: `NOT EXISTS (SELECT 1 FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
              WHERE i.banco_id = ? AND (c.avulsos = 0 OR i.status <> 'DISPONIVEL'))`,
      binds: [item.id],
    },
    "este item está em uma CEG ou tem claim na vitrine e não pode ser excluído.",
    [
      soltarAvulsos(db, [item.id]),
      db.prepare(`DELETE FROM itens_banco WHERE id = ?`).bind(item.id),
      auditar(db, user, "ITEM", `excluiu do banco o item ${item.codigo} (${item.nome})`, item.id),
    ],
  );
  if (item.foto_key) await apagarFotos(env, [item.foto_key]);
  return json({ ok: true });
}

/** Grava a foto (ou tira, com `chave` null) e apaga do R2 a que saiu. */
async function trocarFoto(ctx: Ctx, chave: string | null) {
  const { db, env, user } = ctx;
  const item = await itemDoBanco(ctx);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM itens_banco WHERE id = ? AND foto_key IS ?)`,
      binds: [item.id, item.foto_key],
    },
    "a foto mudou enquanto você editava. confira e salve de novo.",
    [
      db
        .prepare(
          `UPDATE itens_banco SET foto_key = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(chave, user.id, agoraIso(), item.id),
      auditar(
        db,
        user,
        "ITEM",
        `${chave ? "incluiu" : "tirou"} a foto do item ${item.codigo}`,
        item.id,
      ),
    ],
  );
  if (item.foto_key) await apagarFotos(env, [item.foto_key]);
  return json({ ok: true });
}

/** POST /api/banco-itens/:id/foto (multipart, uma imagem): inclui ou troca. */
async function enviarFoto(ctx: Ctx) {
  await itemDoBanco(ctx);
  const { arquivos } = await lerImagens(ctx.request, 1);
  if (!arquivos[0]) throw new ErroHttp(400, "escolha uma foto.");
  const chave = `itens/${comunidadeDaSessao(ctx.user)}/${novoId("fti")}`;
  return comArquivos(ctx.env, [{ chave, arquivo: arquivos[0] }], () => trocarFoto(ctx, chave));
}

/**
 * GET /api/banco-itens/:id/foto — a equipe da comunidade; joiner, só de avulso: na vitrine da
 * comunidade de que participa, ou que já é da própria conta.
 */
async function verFoto({ db, env, user, params }: Ctx) {
  const equipe = user.role === "GOM";
  const row = await db
    .prepare(
      equipe
        ? `SELECT foto_key, codigo FROM itens_banco WHERE id = ? AND comunidade_id = ?`
        : `SELECT b.foto_key, b.codigo ${NA_VITRINE} AND b.id = ?1 AND b.comunidade_id IN
                  (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?2)
           UNION ALL
           SELECT b.foto_key, b.codigo FROM itens_banco b JOIN ceg_items i ON i.banco_id = b.id
             JOIN cegs c ON c.id = i.ceg_id JOIN claims k ON k.id = i.claim_id
            WHERE b.id = ?1 AND c.avulsos = 1 AND k.joiner_id = ?2 LIMIT 1`,
    )
    .bind(params["id"], equipe ? comunidadeDaSessao(user) : user.id)
    .first<{ foto_key: string | null; codigo: string }>();
  if (!row?.foto_key) throw naoEncontrado();
  return servirArquivo(env, row.foto_key, { nome: row.codigo });
}

// ── Inventário da CEG ───────────────────────────────────────────────────────

export const NovoItemSchema = z.object({
  codigo,
  nome,
  valor: dinheiro,
  /** Fica só no item do banco (`itens_banco.categoria`). */
  categoria: categoria.optional(),
  /** Também ficam no item do banco. */
  tags: TagsSchema.optional(),
  avaria: z.boolean().optional(),
  avariaNota: z.string().trim().max(500).optional(),
});
type NovoItem = z.infer<typeof NovoItemSchema>;

/** INSERT dos itens de uma CEG, já vinculados ao banco. */
const comandoAtrelar = (
  db: D1Database,
  user: AuthUser,
  cegId: string,
  itens: (NovoItem & { bancoId: string })[],
) =>
  db
    .prepare(
      `INSERT INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents, avaria, avaria_nota,
                              atualizado_por_id, atualizado_em)
       SELECT value ->> 'id', ?1, value ->> 'codigo', value ->> 'bancoId', value ->> 'nome',
              value ->> 'cents', value ->> 'avaria', value ->> 'avariaNota', ?2, ?3
         FROM json_each(?4)`,
    )
    .bind(
      cegId,
      user.id,
      agoraIso(),
      JSON.stringify(
        itens.map((i) => ({
          id: novoId("it"),
          codigo: i.codigo,
          bancoId: i.bancoId,
          nome: i.nome,
          cents: centavos(i.valor),
          avaria: i.avaria ? 1 : 0,
          avariaNota: (i.avaria && i.avariaNota) || null,
        })),
      ),
    );

/** Itens novos de uma CEG: entram no banco da comunidade (ITM-…) e na CEG, na mesma transação. */
export function comandosItensNovos(
  db: D1Database,
  user: AuthUser,
  ceg: { id: string; comunidadeId: string },
  novos: NovoItem[],
): D1PreparedStatement[] {
  if (novos.length === 0) return [];
  const itens = novos.map((i) => ({ ...i, bancoId: novoId("bi") }));
  return [
    db
      .prepare(
        `INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, categoria,
                                  atualizado_por_id, atualizado_em, etapa, tags)
         SELECT value ->> 'id',
                'ITM-' || printf('%04d', key + 1 + (SELECT COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0)
                                                      FROM itens_banco WHERE comunidade_id = ?1)),
                ?1, value ->> 'nome', value ->> 'cents', value ->> 'categoria', ?2, ?3, 'DISPONIVEL', value ->> 'tags'
           FROM json_each(?4)`,
      )
      .bind(
        ceg.comunidadeId,
        user.id,
        agoraIso(),
        JSON.stringify(
          itens.map((i) => ({
            id: i.bancoId,
            nome: i.nome,
            cents: centavos(i.valor),
            categoria: i.categoria ?? null,
            tags: JSON.stringify(i.tags ?? []),
          })),
        ),
      ),
    comandoAtrelar(db, user, ceg.id, itens),
  ];
}

/** Primeiro código que se repete na lista (sem diferenciar maiúsculas). */
export function codigoRepetido(codigos: string[]): string | undefined {
  const vistos = new Set<string>();
  return codigos.find((c) => vistos.size === vistos.add(c.toLowerCase()).size);
}

async function cegComItens(ctx: Ctx) {
  const ceg = await cegDaEquipe(ctx, ctx.params["id"]);
  if (ceg.tipo === "CAIXA_MERCARI") throw naoEncontrado();
  return ceg;
}

async function criarItem(ctx: Ctx) {
  const { db, user, request } = ctx;
  const item = await corpo(request, NovoItemSchema);
  const ceg = await cegComItens(ctx);
  try {
    await db.batch([
      ...comandosItensNovos(db, user, { id: ceg.id, comunidadeId: ceg.comunidade_id }, [item]),
      auditar(
        db,
        user,
        "ITEM",
        `cadastrou o item #${item.codigo} (${item.nome}) por ${brl(centavos(item.valor))} em ${ceg.codigo}`,
        ceg.id,
      ),
    ]);
  } catch (e) {
    if (violouUnique(e)) {
      throw new ErroHttp(409, `já existe um item com o código ${item.codigo}.`);
    }
    throw e;
  }
  return json({ ok: true }, 201);
}

export const ItensNovosSchema = z
  .array(NovoItemSchema)
  .max(MAX_ITENS_POR_VEZ, "itens demais de uma vez.");

/** Vários itens novos na CEG de uma vez (lista colada): todos ou nenhum. */
async function criarItens(ctx: Ctx) {
  const { db, user, request } = ctx;
  const itens = await corpo(request, ItensNovosSchema.min(1, "inclua pelo menos um item."));
  const ceg = await cegComItens(ctx);
  const repetido = codigoRepetido(itens.map((i) => i.codigo));
  if (repetido) throw new ErroHttp(400, `o código ${repetido} está repetido.`);
  try {
    await db.batch([
      ...comandosItensNovos(db, user, { id: ceg.id, comunidadeId: ceg.comunidade_id }, itens),
      auditar(
        db,
        user,
        "ITEM",
        `cadastrou ${itens.length} item(ns) em ${ceg.codigo}: ${itens.map((i) => `#${i.codigo}`).join(", ")}`,
        ceg.id,
      ),
    ]);
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, "um dos códigos já existe nesta CEG.");
    throw e;
  }
  return json({ ok: true }, 201);
}

const DoBancoSchema = z
  .array(z.object({ bancoId: z.string().min(1).max(100), codigo, valor: dinheiro }))
  .min(1, "escolha pelo menos um item do banco.")
  .max(200, "itens demais de uma vez.");

/** Atrela itens do banco à CEG: todos ou nenhum. */
async function atrelar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const vinculos = await corpo(request, DoBancoSchema);
  const ceg = await cegComItens(ctx);
  const repetido = codigoRepetido(vinculos.map((v) => v.codigo));
  if (repetido) throw new ErroHttp(400, `o código ${repetido} está repetido.`);
  const { results } = await db
    .prepare(
      `SELECT id, codigo, nome FROM itens_banco
        WHERE comunidade_id = ? AND id IN (SELECT value FROM json_each(?))`,
    )
    .bind(ceg.comunidade_id, JSON.stringify(vinculos.map((v) => v.bancoId)))
    .all<{ id: string; codigo: string; nome: string }>();
  const banco = new Map(results.map((b) => [b.id, b]));
  if (vinculos.some((v) => !banco.has(v.bancoId))) throw naoEncontrado();
  const ids = vinculos.map((v) => v.bancoId);
  try {
    await transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM cegs c LEFT JOIN ceg_schedules s ON s.ceg_id = c.id
                WHERE c.id = ? AND c.status = 'ABERTA' AND (s.fecha_em IS NULL OR s.fecha_em > ?))
              AND NOT EXISTS (SELECT 1 FROM json_each(?) j WHERE ${avulsoComClaim("j.value")})`,
        binds: [ceg.id, agoraIso(), JSON.stringify(ids)],
      },
      "só dá para atrelar itens sem claim na vitrine, e a CEGs abertas, com a rodada de claims ainda não encerrada.",
      [
        soltarAvulsos(db, ids),
        comandoAtrelar(
          db,
          user,
          ceg.id,
          vinculos.map((v) => ({ ...v, nome: banco.get(v.bancoId)!.nome })),
        ),
        auditar(
          db,
          user,
          "ITEM",
          `atrelou à ${ceg.codigo}: ${vinculos.map((v) => `${banco.get(v.bancoId)!.codigo} como #${v.codigo}`).join(", ")}`,
          ceg.id,
        ),
      ],
    );
  } catch (e) {
    if (violouUnique(e, "banco_id")) throw new ErroHttp(409, "um dos itens já está em uma CEG.");
    if (violouUnique(e)) throw new ErroHttp(409, "um dos códigos já existe nesta CEG.");
    throw e;
  }
  return json({ ok: true }, 201);
}

interface ItemRow {
  id: string;
  ceg_id: string;
  codigo: string;
  banco_id: string | null;
  nome: string;
  valor_cents: number;
  status: string;
  pagamento: string | null;
  avaria: number;
  abandonado: number;
  claim_id: string | null;
  joiner_id: string | null;
  joiner_username: string | null;
  avulsos: number;
}

/** Item de uma CEG da comunidade, com a dona do claim confirmado, ou 404. */
async function itemDaEquipe({ db, user, params }: Ctx): Promise<ItemRow> {
  const row = await db
    .prepare(
      `SELECT i.*, c.avulsos, cl.joiner_id, u.username AS joiner_username FROM ceg_items i
         JOIN cegs c ON c.id = i.ceg_id LEFT JOIN claims cl ON cl.id = i.claim_id
         LEFT JOIN users u ON u.id = cl.joiner_id
        WHERE i.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<ItemRow>();
  if (!row) throw naoEncontrado();
  return row;
}

const EditarItemSchema = NovoItemSchema.extend({
  abandonado: z.boolean().optional(),
  /** null tira a categoria; ausente, ela fica como está. */
  categoria: categoria.nullable().optional(),
});

async function editarItem(ctx: Ctx) {
  const { db, user, request } = ctx;
  const d = await corpo(request, EditarItemSchema);
  const item = await itemDaEquipe(ctx);
  const valor = centavos(d.valor);
  if (item.pagamento === "PAGO" && (valor !== item.valor_cents || d.abandonado)) {
    throw new ErroHttp(409, "este item já está pago: o valor não muda mais.");
  }
  if (item.avulsos && (valor !== item.valor_cents || d.codigo !== item.codigo)) {
    throw new ErroHttp(409, "o código e o valor de um item avulso são os do banco de itens.");
  }
  const avaria = !!d.avaria;
  const abandonado = item.status === "CONFIRMADO" && !!d.abandonado;
  try {
    await transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM ceg_items WHERE id = ? AND status = ? AND pagamento IS ?)`,
        binds: [item.id, item.status, item.pagamento],
      },
      "o item mudou enquanto você editava. confira e salve de novo.",
      [
        db
          .prepare(
            `UPDATE ceg_items SET codigo = ?, nome = ?, valor_cents = ?, avaria = ?, avaria_nota = ?,
                    abandonado = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
          )
          .bind(
            d.codigo,
            d.nome,
            valor,
            avaria ? 1 : 0,
            (avaria && d.avariaNota) || null,
            abandonado ? 1 : 0,
            user.id,
            agoraIso(),
            item.id,
          ),
        // O nome é um só: vale também no banco, como a categoria e as tags. O valor é de cada CEG.
        db
          .prepare(
            `UPDATE itens_banco SET nome = ?1, atualizado_por_id = ?2, atualizado_em = ?3,
                    categoria = CASE WHEN ?5 = 1 THEN ?6 ELSE categoria END, tags = COALESCE(?7, tags)
              WHERE id = ?4 AND (nome <> ?1 OR (?5 = 1 AND categoria IS NOT ?6) OR tags <> ?7)`,
          )
          .bind(
            d.nome,
            user.id,
            agoraIso(),
            item.banco_id,
            d.categoria === undefined ? 0 : 1,
            d.categoria ?? null,
            d.tags ? JSON.stringify(d.tags) : null,
          ),
        auditar(
          db,
          user,
          "ITEM",
          `editou o item #${item.codigo}${valor !== item.valor_cents ? `: valor ${brl(item.valor_cents)} → ${brl(valor)}` : ""}${avaria && !item.avaria ? " · marcou avaria" : ""}${abandonado && !item.abandonado ? " · marcou abandonado" : ""}`,
          item.id,
        ),
        // Avisa a dona do item quando a GOM marca uma avaria nova
        ...(item.joiner_id && avaria && !item.avaria
          ? [
              notificar(db, item.joiner_id, {
                comunidadeId: comunidadeDaSessao(user),
                tipo: "CLAIM_ITEM",
                titulo: "item com avaria",
                mensagem: `o ${d.codigo} (${d.nome}) chegou com avaria${d.avariaNota ? `: ${d.avariaNota}` : "."} fale com a equipe pelo chat.`,
                link: "/claims",
              }),
            ]
          : []),
      ],
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, `já existe um item com o código ${d.codigo}.`);
    throw e;
  }
  return json({ ok: true });
}

/** Só item sem claims ativos. Ele volta a ficar livre no banco. */
async function excluirItem(ctx: Ctx) {
  const { db, user } = ctx;
  const item = await itemDaEquipe(ctx);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_items WHERE id = ? AND status = 'DISPONIVEL')`,
      binds: [item.id],
    },
    "este item tem claims e não pode ser removido.",
    [
      // Fora da CEG, o item segue no ponto em que ela estava
      db
        .prepare(
          `UPDATE itens_banco SET etapa = (SELECT ${etapaAoSair("status")} FROM cegs WHERE id = ?1)
            WHERE id = ?2 AND EXISTS (SELECT 1 FROM cegs
              WHERE id = ?1 AND avulsos = 0 AND status <> 'ABERTA')`,
        )
        .bind(item.ceg_id, item.banco_id),
      db.prepare(`DELETE FROM ceg_items WHERE id = ?`).bind(item.id),
      auditar(db, user, "ITEM", `tirou da CEG o item #${item.codigo} (${item.nome})`, item.id),
    ],
  );
  return json({ ok: true });
}

export const mensagemSistema = (db: D1Database, cegId: string, texto: string) =>
  db
    .prepare(
      `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
       VALUES (?, ?, 'sistema', 'KNODORI', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'), 'SISTEMA')`,
    )
    .bind(novoId("cmsg"), cegId, texto);

/** Item abandonado volta ao estoque: o claim confirmado vira rejeitado. */
async function liberarItem(ctx: Ctx) {
  const { db, user } = ctx;
  const item = await itemDaEquipe(ctx);
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_items WHERE id = ? AND abandonado = 1 AND claim_id = ?)`,
      binds: [item.id, item.claim_id],
    },
    "marque o item como abandonado antes de devolver ao estoque.",
    [
      db
        .prepare(
          `UPDATE ceg_items SET status = 'DISPONIVEL', claim_id = NULL, pagamento = NULL,
                  abandonado = 0, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(user.id, agora, item.id),
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', decidido_em = ?, decidido_por_id = ?,
                  motivo = 'item abandonado' WHERE id = ?`,
        )
        .bind(agora, user.id, item.claim_id),
      mensagemSistema(db, item.ceg_id, `o ${item.codigo} (${item.nome}) voltou para o estoque`),
      auditar(
        db,
        user,
        "ITEM",
        `devolveu ao estoque o item #${item.codigo}, abandonado por ${item.joiner_username}`,
        item.id,
      ),
      ...(item.joiner_id
        ? [
            notificar(db, item.joiner_id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "CLAIM_ITEM",
              titulo: "item liberado",
              mensagem: `o ${item.codigo} (${item.nome}) foi marcado como abandonado e voltou para o estoque.`,
              link: "/claims",
            }),
          ]
        : []),
    ],
  );
  return json({ ok: true });
}

const PagamentoSchema = z.object({ pagamento: z.enum(["PENDENTE", "PAGO"]) });

/** "pago" exige um comprovante já anexado (POST /api/comprovantes/CEG_ITEM/:id). */
async function pagamentoDoItem(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { pagamento } = await corpo(request, PagamentoSchema);
  const item = await itemDaEquipe(ctx);
  if (item.pagamento === pagamento) return json({ ok: true });
  const pago = pagamento === "PAGO";
  const montar = await mensagensDaEquipe(db, user);
  await transacao(
    db,
    pago
      ? {
          sql: `EXISTS (SELECT 1 FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id
                  JOIN comprovantes k ON k.contexto = 'CEG_ITEM' AND k.ref_id = i.id
                       AND k.joiner_id = cl.joiner_id
                 WHERE i.id = ? AND i.status = 'CONFIRMADO' AND i.abandonado = 0)`,
          binds: [item.id],
        }
      : {
          sql: `NOT EXISTS (SELECT 1 FROM envio_itens WHERE origem = 'CLAIM' AND ref_id = ?1)
                AND NOT EXISTS (SELECT 1 FROM repasses WHERE ceg_item_id = ?1 AND status = 'PENDENTE')`,
          binds: [item.id],
        },
    pago
      ? "anexe o comprovante do pagamento antes de marcar como pago."
      : "este item já está em um envio ou em um repasse.",
    [
      db
        .prepare(
          `UPDATE ceg_items SET pagamento = ?, atualizado_por_id = ?, atualizado_em = ?
            WHERE id = ? AND status = 'CONFIRMADO'`,
        )
        .bind(pagamento, user.id, agoraIso(), item.id),
      auditar(
        db,
        user,
        "PAGAMENTO",
        `marcou o item #${item.codigo} de ${item.joiner_username} como ${pago ? "pago" : "pagamento pendente"}`,
        item.id,
      ),
      ...(pago && item.joiner_id
        ? [
            notificar(db, item.joiner_id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "PAGAMENTO_CONFIRMADO",
              titulo: "pagamento confirmado",
              mensagem: montar("pagamento_item", { item: `${item.codigo} (${item.nome})` }),
              link: "/compras",
            }),
          ]
        : []),
    ],
  );
  return json({ ok: true });
}

// ── Agenda dos claims ───────────────────────────────────────────────────────

const instante = z.string().datetime({ message: "data inválida." });
export const AgendaSchema = z
  .object({
    abreEm: instante,
    fechaEm: instante.optional(),
    avisoMinutos: z.number().int().min(0).max(1440),
  })
  .refine((a) => !a.fechaEm || a.fechaEm > a.abreEm, {
    message: "o encerramento precisa ser depois da abertura.",
  });

/** Agendar de novo rearma os avisos. */
export const comandoAgenda = (
  db: D1Database,
  user: AuthUser,
  cegId: string,
  a: z.infer<typeof AgendaSchema>,
) =>
  db
    .prepare(
      `INSERT INTO ceg_schedules (ceg_id, abre_em, fecha_em, aviso_minutos, por_id, atualizado_em)
       VALUES (?1,?2,?3,?4,?5,?6)
       ON CONFLICT (ceg_id) DO UPDATE SET abre_em = ?2, fecha_em = ?3, aviso_minutos = ?4,
         por_id = ?5, atualizado_em = ?6, aviso_enviado = 0, abertura_enviada = 0`,
    )
    .bind(
      cegId,
      new Date(a.abreEm).toISOString(),
      a.fechaEm ? new Date(a.fechaEm).toISOString() : null,
      a.avisoMinutos,
      user.id,
      agoraIso(),
    );

async function agendar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const agenda = await corpo(request, AgendaSchema);
  const ceg = await cegComItens(ctx);
  await db.batch([
    comandoAgenda(db, user, ceg.id, agenda),
    auditar(
      db,
      user,
      "CLAIM",
      `agendou os claims de ${ceg.nome} para ${dataHora(agenda.abreEm)}`,
      ceg.id,
    ),
  ]);
  return json({ ok: true });
}

/** Encerra a rodada agora; claims pendentes continuam esperando a GOM. */
async function encerrar(ctx: Ctx) {
  const { db, user } = ctx;
  const ceg = await cegComItens(ctx);
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_schedules WHERE ceg_id = ?1 AND abre_em < ?2
                AND (fecha_em IS NULL OR fecha_em > ?2))`,
      binds: [ceg.id, agora],
    },
    "a rodada de claims não está aberta.",
    [
      db
        .prepare(
          `UPDATE ceg_schedules SET fecha_em = ?, por_id = ?, atualizado_em = ? WHERE ceg_id = ?`,
        )
        .bind(agora, user.id, agora, ceg.id),
      mensagemSistema(db, ceg.id, "rodada de claims encerrada. valeu por participar!"),
      auditar(db, user, "CLAIM", `encerrou a rodada de claims de ${ceg.nome}`, ceg.id),
    ],
  );
  return json({ ok: true });
}

export const rotasItens = [
  rota("GET", "/api/banco-itens", ["GOM"], listarBanco),
  rota("POST", "/api/banco-itens", ["GOM"], criarBanco),
  rota("POST", "/api/banco-itens/em-lote", ["GOM"], criarBancoEmLote),
  rota("PATCH", "/api/banco-itens/:id", ["GOM"], editarBanco),
  rota("DELETE", "/api/banco-itens/:id", ["GOM"], excluirBanco),
  rota("GET", "/api/banco-itens/:id/foto", ["GOM", "JOINER"], verFoto),
  rota("POST", "/api/banco-itens/:id/foto", ["GOM"], enviarFoto),
  rota("DELETE", "/api/banco-itens/:id/foto", ["GOM"], (ctx) => trocarFoto(ctx, null)),
  rota("POST", "/api/cegs/:id/itens", ["GOM"], criarItem),
  rota("POST", "/api/cegs/:id/itens-em-lote", ["GOM"], criarItens),
  rota("POST", "/api/cegs/:id/itens-do-banco", ["GOM"], atrelar),
  rota("PUT", "/api/cegs/:id/agenda", ["GOM"], agendar),
  rota("POST", "/api/cegs/:id/encerrar-claims", ["GOM"], encerrar),
  rota("PATCH", "/api/itens/:id", ["GOM"], editarItem),
  rota("DELETE", "/api/itens/:id", ["GOM"], excluirItem),
  rota("POST", "/api/itens/:id/liberar", ["GOM"], liberarItem),
  rota("POST", "/api/itens/:id/pagamento", ["GOM"], pagamentoDoItem),
];
