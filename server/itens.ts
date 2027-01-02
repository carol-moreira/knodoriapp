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
import { MAX_DESCONTO, comDesconto } from "../src/app/lib/desconto";
import { IMAGENS_POR_ENVIO } from "../src/app/lib/imagem-types";
import { CORES_GRUPO, type Grupo } from "../src/app/lib/grupos";
import { MAX_GRUPO_KPOP, normalizarGrupoKpop } from "../src/app/lib/grupos-kpop";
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
import { avisoDaVitrine } from "./avisos-vitrine";
import {
  ETAPA_AVULSO,
  NA_VITRINE,
  avulsoComClaim,
  etapaAoSair,
  fotosDe,
  fotosSql,
  grupoDe,
  soltarAvulsos,
  valorCheio,
} from "./avulsos";
import { cegDaEquipe, cegsVisiveis, limparConfirmacao } from "./cegs";
import { comArquivos, servirArquivo } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

export const dinheiro = z
  .number({ error: "informe um valor maior que zero." })
  .min(0.01, "informe um valor maior que zero.")
  .max(1_000_000, "valor alto demais.");
/** % inteiro sobre o `valor` do corpo; 0 tira. Ausente e com o mesmo valor, fica como está. */
export const desconto = z
  .number()
  .int("o desconto é um número inteiro.")
  .min(0, "desconto inválido.")
  .max(MAX_DESCONTO, `o desconto vai até ${MAX_DESCONTO}%.`);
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

interface PrecoSalvo {
  valor_cents: number;
  valor_cheio_cents: number | null;
}

/** O que gravar: `valor_cents` é o cobrado, e o de antes do desconto vai em `valor_cheio_cents`. */
function preco(d: { valor: number; desconto?: number }, atual?: PrecoSalvo): PrecoSalvo {
  const cheio = centavos(d.valor);
  if (d.desconto === undefined && atual?.valor_cents === cheio) {
    return { valor_cents: cheio, valor_cheio_cents: atual.valor_cheio_cents };
  }
  const cents = comDesconto(cheio, d.desconto ?? 0);
  return { valor_cents: cents, valor_cheio_cents: cents < cheio ? cheio : null };
}

/** Cor do grupo e as que saem com ele; null = sem grupo. Ausente, fica como está. */
export const grupo = z
  .object({ cor: z.enum(CORES_GRUPO), saiCom: z.array(z.enum(CORES_GRUPO)).max(20) })
  .transform(({ cor, saiCom }): Grupo => ({
    cor,
    saiCom: CORES_GRUPO.filter((c) => c !== cor && saiCom.includes(c)),
  }))
  .nullable();
const grupoJson = (g: Grupo | null | undefined) => (g ? JSON.stringify(g) : null);

/** Grupo de k-pop, já normalizado; null = sem grupo. Ausente, fica como está. */
export const grupoKpop = z
  .string()
  .max(200)
  .transform(normalizarGrupoKpop)
  .refine((g) => g.length > 0, "escreva o nome do grupo.")
  .refine((g) => g.length <= MAX_GRUPO_KPOP, `o grupo tem até ${MAX_GRUPO_KPOP} letras.`)
  .nullable();

// ── Banco de itens ──────────────────────────────────────────────────────────

const BancoSchema = z.object({
  nome: z.string().trim().min(1, "dê um nome para o item.").max(200, "nome longo demais."),
  valor: dinheiro,
  desconto: desconto.optional(),
  categoria: categoria.optional(),
  notas: z.string().trim().max(1000).optional(),
  naVitrine: z.boolean().default(true),
  /** Status como avulso. Ausente: novo item fica disponível; na edição, fica como está. */
  etapa: z.enum(STATUS_AVULSO).optional(),
  tags: TagsSchema.optional(),
  grupo: grupo.optional(),
  grupoKpop: grupoKpop.optional(),
});

async function listarBanco({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT b.*, ${ETAPA_AVULSO} AS etapa_atual, ${fotosSql("b.id")} AS fotos, u.nome AS u_nome, u.username AS u_username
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
      valor_cheio_cents: number | null;
      categoria: ItemBanco["categoria"] | null;
      notas: string | null;
      fotos: string;
      na_vitrine: number;
      etapa_atual: AvulsoStatus;
      tags: string;
      grupo: string | null;
      grupo_kpop: string | null;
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
      valorCheio: valorCheio(r.valor_cents, r.valor_cheio_cents),
      categoria: r.categoria ?? undefined,
      notas: r.notas ?? undefined,
      fotos: fotosDe(r.fotos),
      naVitrine: !!r.na_vitrine,
      etapa: r.etapa_atual,
      tags: JSON.parse(r.tags) as string[],
      grupo: grupoDe(r.grupo),
      grupoKpop: r.grupo_kpop ?? undefined,
      criadoEm: r.criado_em,
      atualizadoPor: autoria(r.atualizado_por_id, r.u_nome, r.u_username, r.atualizado_em),
    })),
  );
}

/** Itens novos no banco, todos ou nenhum, na ordem recebida: códigos ITM-… em sequência. */
async function cadastrarNoBanco({ db, user }: Ctx, novos: z.infer<typeof BancoSchema>[]) {
  const comunidadeId = comunidadeDaSessao(user);
  const itens = novos.map((d) => ({ ...d, id: novoId("bi") }));
  const avisar = await avisoDaVitrine(
    db,
    user,
    itens.map((i) => i.id),
    { novos: true },
  );
  const [, r] = await db.batch<{ id: string; codigo: string; nome: string }>([
    db
      .prepare(
        `INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, valor_cheio_cents,
                                  categoria, notas, atualizado_por_id, atualizado_em, na_vitrine, etapa, tags,
                                  grupo, grupo_kpop)
         SELECT value ->> 'id',
                'ITM-' || printf('%04d', key + 1 + (SELECT COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0)
                                                      FROM itens_banco WHERE comunidade_id = ?1)),
                ?1, value ->> 'nome', value ->> 'valor_cents', value ->> 'valor_cheio_cents',
                value ->> 'categoria', value ->> 'notas',
                ?2, ?3, value ->> 'naVitrine', value ->> 'etapa', value ->> 'tags',
                value ->> 'grupo', value ->> 'grupoKpop'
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
            ...preco(d),
            categoria: d.categoria ?? null,
            notas: d.notas || null,
            naVitrine: d.naVitrine ? 1 : 0,
            etapa: d.etapa ?? "DISPONIVEL",
            tags: JSON.stringify(d.tags ?? []),
            grupo: grupoJson(d.grupo),
            grupoKpop: d.grupoKpop ?? null,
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
    ...avisar,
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
      `SELECT b.id, b.codigo, b.nome, b.valor_cents, b.valor_cheio_cents, ${ETAPA_AVULSO} AS etapa,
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
      valor_cents: number;
      valor_cheio_cents: number | null;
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
  const { valor_cents: cents, valor_cheio_cents: cheio } = preco(d, item);
  // Igual ao atual não grava: o "reservado" de um claim não pode virar reserva da equipe
  const etapa = d.etapa === item.etapa ? undefined : d.etapa;
  if (etapa && item.pago && AVULSO_EM_VENDA.includes(etapa)) {
    throw new ErroHttp(409, "este item já está pago e não volta para a venda.");
  }
  const avisar = await avisoDaVitrine(db, user, [item.id]);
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
          `UPDATE itens_banco SET nome = ?, valor_cents = ?, valor_cheio_cents = ?, categoria = ?, notas = ?,
                  na_vitrine = ?, etapa = COALESCE(?, etapa), tags = COALESCE(?, tags),
                  grupo = CASE WHEN ? = 1 THEN ? ELSE grupo END,
                  grupo_kpop = CASE WHEN ? = 1 THEN ? ELSE grupo_kpop END,
                  atualizado_por_id = ?, atualizado_em = ?
            WHERE id = ?`,
        )
        .bind(
          d.nome,
          cents,
          cheio,
          d.categoria ?? null,
          d.notas || null,
          d.naVitrine ? 1 : 0,
          etapa ?? null,
          d.tags ? JSON.stringify(d.tags) : null,
          d.grupo === undefined ? 0 : 1,
          grupoJson(d.grupo),
          d.grupoKpop === undefined ? 0 : 1,
          d.grupoKpop ?? null,
          user.id,
          agoraIso(),
          item.id,
        ),
      db
        .prepare(
          `UPDATE ceg_items SET nome = ?, valor_cents = ?, valor_cheio_cents = ?
            WHERE banco_id = ? AND ceg_id IN (SELECT id FROM cegs WHERE avulsos = 1)`,
        )
        .bind(d.nome, cents, cheio, item.id),
      auditar(db, user, "ITEM", `editou o item ${item.codigo} do banco`, item.id),
      ...(etapa && AVISO_AVULSO[etapa]
        ? [avisarDonaDoAvulso(db, item.id, `${d.nome} ${AVISO_AVULSO[etapa]}`, etapa)]
        : []),
      ...avisar,
    ],
  );
  return json({ ok: true });
}

async function excluirBanco(ctx: Ctx) {
  const { db, env, user } = ctx;
  const item = await itemDoBanco(ctx);
  const { results: fotos } = await db
    .prepare(`SELECT r2_key FROM item_fotos WHERE banco_id = ?`)
    .bind(item.id)
    .all<{ r2_key: string }>();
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
  await apagarFotos(
    env,
    fotos.map((f) => f.r2_key),
  );
  return json({ ok: true });
}

const assinarItem = (db: D1Database, user: AuthUser, id: string) =>
  db
    .prepare(`UPDATE itens_banco SET atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`)
    .bind(user.id, agoraIso(), id);

/**
 * POST /api/banco-itens/:id/fotos (multipart, uma ou mais imagens em `arquivo`). O item não tem
 * limite de fotos: a tela envia em partes.
 */
async function incluirFotos(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const item = await itemDoBanco(ctx);
  const { arquivos } = await lerImagens(request, IMAGENS_POR_ENVIO);
  if (arquivos.length === 0) throw new ErroHttp(400, "escolha pelo menos uma foto.");
  const novas = arquivos.map((arquivo) => {
    const id = novoId("fti");
    return { id, chave: `itens/${comunidadeDaSessao(user)}/${id}`, arquivo };
  });
  const agora = agoraIso();
  await comArquivos(env, novas, () =>
    db.batch([
      ...novas.map((n) =>
        db
          .prepare(`INSERT INTO item_fotos (id, banco_id, r2_key, por_id, em) VALUES (?,?,?,?,?)`)
          .bind(n.id, item.id, n.chave, user.id, agora),
      ),
      assinarItem(db, user, item.id),
      auditar(db, user, "ITEM", `incluiu ${novas.length} foto(s) no item ${item.codigo}`, item.id),
    ]),
  );
  return json({ ok: true }, 201);
}

async function excluirFoto({ db, env, user, params }: Ctx) {
  const foto = await db
    .prepare(
      `SELECT f.id, f.r2_key, b.id AS banco_id, b.codigo FROM item_fotos f
         JOIN itens_banco b ON b.id = f.banco_id WHERE f.id = ? AND b.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{ id: string; r2_key: string; banco_id: string; codigo: string }>();
  if (!foto) throw naoEncontrado();
  await db.batch([
    db.prepare(`DELETE FROM item_fotos WHERE id = ?`).bind(foto.id),
    assinarItem(db, user, foto.banco_id),
    auditar(db, user, "ITEM", `excluiu uma foto do item ${foto.codigo}`, foto.banco_id),
  ]);
  await apagarFotos(env, [foto.r2_key]);
  return json({ ok: true });
}

/**
 * GET /api/item-fotos/:id — a equipe da comunidade, e os itens da própria conta em outras; joiner, de item em uma CEG que vê, de avulso na
 * vitrine da comunidade de que participa, ou de item que já é da própria conta.
 */
async function verFoto({ db, env, user, params }: Ctx) {
  const equipe = user.role === "GOM";
  const v = cegsVisiveis(user);
  const foto = await db
    .prepare(
      `SELECT f.r2_key, x.codigo FROM item_fotos f JOIN itens_banco x ON x.id = f.banco_id
        WHERE f.id = ?1 AND ${
          equipe
            ? `(x.comunidade_id = ?2 OR EXISTS (SELECT 1 FROM ceg_items i
                 JOIN claims k ON k.id = i.claim_id WHERE i.banco_id = x.id AND k.joiner_id = ?3))`
            : `(x.id IN (SELECT b.id ${NA_VITRINE} AND b.comunidade_id IN
                    (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?2))
                OR EXISTS (SELECT 1 FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
                     LEFT JOIN claims k ON k.id = i.claim_id
                    WHERE i.banco_id = x.id AND (k.joiner_id = ?2
                       OR (c.avulsos = 0 AND c.id IN (${v.sql})))))`
        }`,
    )
    .bind(params["id"], ...(equipe ? [comunidadeDaSessao(user), user.id] : [user.id, ...v.binds]))
    .first<{ r2_key: string; codigo: string }>();
  if (!foto) throw naoEncontrado();
  return servirArquivo(env, foto.r2_key, { nome: foto.codigo });
}

// ── Inventário da CEG ───────────────────────────────────────────────────────

export const NovoItemSchema = z.object({
  codigo,
  nome,
  valor: dinheiro,
  desconto: desconto.optional(),
  /** Fica só no item do banco (`itens_banco.categoria`). */
  categoria: categoria.optional(),
  /** Também ficam no item do banco. */
  tags: TagsSchema.optional(),
  grupo: grupo.optional(),
  grupoKpop: grupoKpop.optional(),
  avaria: z.boolean().optional(),
  avariaNota: z.string().trim().max(500).optional(),
});
type NovoItem = z.infer<typeof NovoItemSchema>;

/** INSERT dos itens de uma CEG, já vinculados ao banco. */
const comandoAtrelar = (
  db: D1Database,
  user: AuthUser,
  cegId: string,
  itens: (Omit<NovoItem, "valor" | "desconto"> & PrecoSalvo & { bancoId: string })[],
) =>
  db
    .prepare(
      `INSERT INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents, valor_cheio_cents, avaria,
                              avaria_nota, atualizado_por_id, atualizado_em)
       SELECT value ->> 'id', ?1, value ->> 'codigo', value ->> 'bancoId', value ->> 'nome',
              value ->> 'valor_cents', value ->> 'valor_cheio_cents', value ->> 'avaria', value ->> 'avariaNota', ?2, ?3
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
          valor_cents: i.valor_cents,
          valor_cheio_cents: i.valor_cheio_cents,
          avaria: i.avaria ? 1 : 0,
          avariaNota: (i.avaria && i.avariaNota) || null,
        })),
      ),
    );

export const comIdDoBanco = (itens: NovoItem[]) =>
  itens.map((i) => ({ ...i, bancoId: novoId("bi") }));

/** Itens novos de uma CEG: entram no banco da comunidade (ITM-…) e na CEG, na mesma transação. */
export function comandosItensNovos(
  db: D1Database,
  user: AuthUser,
  ceg: { id: string; comunidadeId: string },
  novos: ReturnType<typeof comIdDoBanco>,
): D1PreparedStatement[] {
  if (novos.length === 0) return [];
  const itens = novos.map((i) => ({ ...i, ...preco(i) }));
  return [
    db
      .prepare(
        `INSERT INTO itens_banco (id, codigo, comunidade_id, nome, valor_cents, valor_cheio_cents,
                                  categoria, atualizado_por_id, atualizado_em, etapa, tags, grupo,
                                  grupo_kpop)
         SELECT value ->> 'id',
                'ITM-' || printf('%04d', key + 1 + (SELECT COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0)
                                                      FROM itens_banco WHERE comunidade_id = ?1)),
                ?1, value ->> 'nome', value ->> 'valor_cents', value ->> 'valor_cheio_cents',
                value ->> 'categoria', ?2, ?3, 'DISPONIVEL', value ->> 'tags',
                value ->> 'grupo', value ->> 'grupoKpop'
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
            valor_cents: i.valor_cents,
            valor_cheio_cents: i.valor_cheio_cents,
            categoria: i.categoria ?? null,
            tags: JSON.stringify(i.tags ?? []),
            grupo: grupoJson(i.grupo),
            grupoKpop: i.grupoKpop ?? null,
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
  const novos = comIdDoBanco([item]);
  const avisar = await avisoDaVitrine(db, user, [novos[0].bancoId], { novos: true });
  try {
    await db.batch([
      ...comandosItensNovos(db, user, { id: ceg.id, comunidadeId: ceg.comunidade_id }, novos),
      auditar(
        db,
        user,
        "ITEM",
        `cadastrou o item #${item.codigo} (${item.nome}) por ${brl(centavos(item.valor))} em ${ceg.codigo}`,
        ceg.id,
      ),
      ...avisar,
    ]);
  } catch (e) {
    if (violouUnique(e)) {
      throw new ErroHttp(409, `já existe um item com o código ${item.codigo}.`);
    }
    throw e;
  }
  return json({ bancoId: novos[0].bancoId }, 201);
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
  const novos = comIdDoBanco(itens);
  const avisar = await avisoDaVitrine(
    db,
    user,
    novos.map((i) => i.bancoId),
    { novos: true },
  );
  try {
    await db.batch([
      ...comandosItensNovos(db, user, { id: ceg.id, comunidadeId: ceg.comunidade_id }, novos),
      auditar(
        db,
        user,
        "ITEM",
        `cadastrou ${itens.length} item(ns) em ${ceg.codigo}: ${itens.map((i) => `#${i.codigo}`).join(", ")}`,
        ceg.id,
      ),
      ...avisar,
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
      `SELECT id, codigo, nome, valor_cents, valor_cheio_cents FROM itens_banco
        WHERE comunidade_id = ? AND id IN (SELECT value FROM json_each(?))`,
    )
    .bind(ceg.comunidade_id, JSON.stringify(vinculos.map((v) => v.bancoId)))
    .all<{ id: string; codigo: string; nome: string } & PrecoSalvo>();
  const banco = new Map(results.map((b) => [b.id, b]));
  if (vinculos.some((v) => !banco.has(v.bancoId))) throw naoEncontrado();
  const ids = vinculos.map((v) => v.bancoId);
  const avisar = await avisoDaVitrine(db, user, ids);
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
          // Pelo mesmo valor do banco, o desconto de lá vai junto
          vinculos.map(({ valor, ...v }) => {
            const b = banco.get(v.bancoId)!;
            return { ...v, nome: b.nome, ...preco({ valor }, b) };
          }),
        ),
        auditar(
          db,
          user,
          "ITEM",
          `atrelou à ${ceg.codigo}: ${vinculos.map((v) => `${banco.get(v.bancoId)!.codigo} como #${v.codigo}`).join(", ")}`,
          ceg.id,
        ),
        ...avisar,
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
  valor_cheio_cents: number | null;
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
  const { valor_cents: valor, valor_cheio_cents: cheio } = preco(d, item);
  if (item.pagamento === "PAGO" && (valor !== item.valor_cents || d.abandonado)) {
    throw new ErroHttp(409, "este item já está pago: o valor não muda mais.");
  }
  if (item.avulsos && (valor !== item.valor_cents || d.codigo !== item.codigo)) {
    throw new ErroHttp(409, "o código e o valor de um item avulso são os do banco de itens.");
  }
  const avisar = await avisoDaVitrine(db, user, item.banco_id ? [item.banco_id] : []);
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
            `UPDATE ceg_items SET codigo = ?, nome = ?, valor_cents = ?, valor_cheio_cents = ?, avaria = ?,
                    avaria_nota = ?, abandonado = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
          )
          .bind(
            d.codigo,
            d.nome,
            valor,
            cheio,
            avaria ? 1 : 0,
            (avaria && d.avariaNota) || null,
            abandonado ? 1 : 0,
            user.id,
            agoraIso(),
            item.id,
          ),
        // O nome é um só: vale também no banco, como a categoria, as tags e os grupos. O valor é de cada CEG.
        db
          .prepare(
            `UPDATE itens_banco SET nome = ?1, atualizado_por_id = ?2, atualizado_em = ?3,
                    categoria = CASE WHEN ?5 = 1 THEN ?6 ELSE categoria END, tags = COALESCE(?7, tags),
                    grupo = CASE WHEN ?8 = 1 THEN ?9 ELSE grupo END,
                    grupo_kpop = CASE WHEN ?10 = 1 THEN ?11 ELSE grupo_kpop END
              WHERE id = ?4 AND (nome <> ?1 OR (?5 = 1 AND categoria IS NOT ?6) OR tags <> ?7
                 OR (?8 = 1 AND grupo IS NOT ?9) OR (?10 = 1 AND grupo_kpop IS NOT ?11))`,
          )
          .bind(
            d.nome,
            user.id,
            agoraIso(),
            item.banco_id,
            d.categoria === undefined ? 0 : 1,
            d.categoria ?? null,
            d.tags ? JSON.stringify(d.tags) : null,
            d.grupo === undefined ? 0 : 1,
            grupoJson(d.grupo),
            d.grupoKpop === undefined ? 0 : 1,
            d.grupoKpop ?? null,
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
        ...avisar,
      ],
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, `já existe um item com o código ${d.codigo}.`);
    throw e;
  }
  return json({ ok: true });
}

/** Só item sem claims ativos. Ele volta a ficar disponível no banco. */
async function excluirItem(ctx: Ctx) {
  const { db, user } = ctx;
  const item = await itemDaEquipe(ctx);
  const avisar = await avisoDaVitrine(db, user, item.banco_id ? [item.banco_id] : []);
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
      ...avisar,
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
  if (!pago && item.joiner_id === user.gomId) {
    throw new ErroHttp(
      409,
      "o item de quem é responsável pela comunidade já nasce pago. para liberar, devolva o item.",
    );
  }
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
                -- Repassado, quem tem o item não é quem pagou por ele
                AND NOT EXISTS (SELECT 1 FROM repasses WHERE ceg_item_id = ?1 AND (status = 'PENDENTE'
                      OR (status = 'CONFIRMADO' AND destinatario_id = ?2)))`,
          binds: [item.id, item.joiner_id],
        },
    pago
      ? "anexe o comprovante do pagamento antes de marcar como pago."
      : "este item já está em um envio ou passou por um repasse, então o pagamento não pode ser desfeito.",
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
        pago
          ? `marcou o item #${item.codigo} de ${item.joiner_username} como pago`
          : `desfez o pagamento do item #${item.codigo} de ${item.joiner_username}`,
        item.id,
      ),
      // Com um item em aberto, a confirmação de que tudo foi pago não vale mais
      ...(pago ? [] : [limparConfirmacao(db, item.ceg_id)]),
      ...(!pago && item.joiner_id
        ? [
            notificar(db, item.joiner_id, {
              comunidadeId: comunidadeDaSessao(user),
              tipo: "COBRANCA",
              titulo: "pagamento reaberto",
              mensagem: montar("pagamento_desfeito", { item: `${item.codigo} (${item.nome})` }),
              link: "/compras",
            }),
          ]
        : []),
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
  rota("POST", "/api/banco-itens/:id/fotos", ["GOM"], incluirFotos),
  rota("GET", "/api/item-fotos/:id", ["GOM", "JOINER"], verFoto),
  rota("DELETE", "/api/item-fotos/:id", ["GOM"], excluirFoto),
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
