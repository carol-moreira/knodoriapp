/**
 * Joiner shop, no dori.club: qualquer pessoa da plataforma anuncia itens pessoais, em set ou por
 * unidade, para a plataforma inteira. O item também pode ser um repasse: algo que a pessoa comprou em uma
 * comunidade e quer passar adiante (a troca de dono é em repasses.ts). A venda é combinada direto entre as
 * pessoas; a administração da KNODORI só pode tirar um anúncio da página. O telefone de quem anuncia só
 * sai do servidor se está visível na conta; o de quem mostra interesse, se a pessoa marcou, e só para
 * quem vende.
 */

import { z } from "zod";
import {
  MAX_ANUNCIOS,
  MAX_CONTATO,
  MAX_DESCRICAO_ANUNCIO,
  MAX_FOTOS_ANUNCIO,
  MAX_ITENS_ANUNCIO,
  MAX_NOME_ITEM,
  MAX_TITULO_ANUNCIO,
  STATUS_ANUNCIO,
  type Anuncio,
  type Interesse,
  type RepasseAnunciado,
  type StatusAnuncio,
  type TipoAnuncio,
} from "../src/app/lib/anuncios";
import type { AuthUser } from "../src/app/lib/auth";
import { ROTA_SHOP } from "../src/app/lib/club";
import { IMAGENS_POR_ENVIO } from "../src/app/lib/imagem-types";
import { LIMITES, tentar } from "./auth/limite";
import {
  auditar,
  avatarSql,
  centavos,
  notificar,
  novoId,
  transacao,
  urlDaLogo,
  violouUnique,
} from "./comum";
import { ETAPA_AVULSO } from "./avulsos";
import { comArquivos, servirArquivo } from "./comprovantes";
import { chavesDe } from "./feedbacks";
import { itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { PARTICIPANTES, PODE_REPASSAR } from "./repasses";
import { TODAS, rota, type Ctx } from "./rotas";

/** A administração só modera: não anuncia nem compra. */
const PESSOAS = ["GOM", "JOINER"] as const;
const MAX_NA_PAGINA = 300;

// ── Leitura ─────────────────────────────────────────────────────────────────

/** SQL: a comunidade do repasse anunciado em `a`; nulo no item pessoal. */
const COMUNIDADE_DO_REPASSE = `COALESCE(
  (SELECT c.comunidade_id FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id WHERE i.id = a.ceg_item_id),
  (SELECT comunidade_id FROM pedidos_mercari WHERE id = a.pedido_id))`;
const participa = (comunidade: string) => (conta: string) =>
  `EXISTS (SELECT 1 FROM ${PARTICIPANTES} q WHERE q.comunidade_id = ${comunidade} AND q.joiner_id = ${conta})`;
/** Quem repassa é joiner na comunidade: é de lá que pede o repasse. */
const ehJoiner = (conta: string) => (comunidade: string) =>
  `EXISTS (SELECT 1 FROM comunidade_joiners q
            WHERE q.comunidade_id = ${comunidade} AND q.joiner_id = ${conta})`;

/** SQL: o repasse anunciado em `a` ainda pode acontecer. Vale para todo item pessoal. */
const REPASSE_VALE = `(CASE
  WHEN a.ceg_item_id IS NOT NULL
    THEN ${PODE_REPASSAR.CLAIM("a.ceg_item_id", "a.autor_id", ehJoiner("a.autor_id"))}
  WHEN a.pedido_id IS NOT NULL
    THEN ${PODE_REPASSAR.MERCARI("a.pedido_id", "a.autor_id", ehJoiner("a.autor_id"))}
  ELSE 1 END)`;

/** SQL: o anúncio `a` está na página para todo mundo: sem ocultar e com algo ainda à venda. */
export const A_VENDA_NO_SHOP = `(a.oculto_em IS NULL AND ${REPASSE_VALE}
  AND EXISTS (SELECT 1 FROM anuncio_itens i WHERE i.anuncio_id = a.id AND i.status <> 'VENDIDO'))`;

/**
 * SQL: quem vê o anúncio `a` (?1 = conta, ?2 = 1 na administração). O que foi todo vendido só aparece
 * para quem anunciou; o oculto, também para a administração; o de quem foi suspenso, para ninguém.
 */
const VISIVEL = `(EXISTS (SELECT 1 FROM users s WHERE s.id = a.autor_id AND s.status = 'ATIVO')
  AND (a.autor_id = ?1 OR ${A_VENDA_NO_SHOP} OR (?2 = 1 AND a.oculto_em IS NOT NULL)))`;

const ehAdmin = (user: AuthUser) => (user.role === "ADMIN" ? 1 : 0);

interface AnuncioRow {
  id: string;
  autor_id: string;
  tipo: TipoAnuncio;
  titulo: string;
  descricao: string | null;
  valor_cents: number | null;
  contato: string | null;
  criado_em: string;
  oculto_em: string | null;
  nome: string;
  username: string;
  avatar: string | null;
  telefone: string | null;
  itens: string;
  fotos: string;
  meu_interesse: string | null;
  interesses: string | null;
  ref_id: string | null;
  comunidade: string | null;
}

/** O que a coluna `comunidade` traz, em JSON. */
interface ComunidadeDoRepasse {
  id: string;
  nome: string;
  logo: string | null;
  trancada: number;
  participo: number;
  joiner: number;
  origem: string | null;
  etapa: RepasseAnunciado["etapa"] | null;
  vale: number;
}

/** Os anúncios que a conta pode ver; com `autorId`, só os dessa pessoa. */
export async function anunciosVisiveis(
  db: D1Database,
  user: AuthUser,
  autorId: string | null = null,
): Promise<Anuncio[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.autor_id, a.tipo, a.titulo, a.descricao, a.valor_cents, a.contato, a.criado_em,
              a.oculto_em, u.nome, u.username, ${avatarSql("u")} AS avatar,
              CASE u.telefone_visivel WHEN 1 THEN u.telefone END AS telefone,
              (SELECT json_object('itens', json(itens), 'telefone', telefone, 'contato', contato)
                 FROM anuncio_interesses
                WHERE anuncio_id = a.id AND interessado_id = ?1) AS meu_interesse,
              CASE a.autor_id WHEN ?1 THEN (SELECT json_group_array(json_object('id', x.id,
                  'nome', p.nome, 'username', p.username, 'avatar', ${avatarSql("p")},
                  'itens', json(x.itens), 'contato', x.contato, 'em', x.em,
                  'telefone', CASE x.telefone WHEN 1 THEN p.telefone END))
                 FROM anuncio_interesses x JOIN users p ON p.id = x.interessado_id
                WHERE x.anuncio_id = a.id AND p.status = 'ATIVO') END AS interesses,
              (SELECT json_group_array(json_object('id', id, 'nome', nome, 'cents', valor_cents,
                                                   'status', status))
                 FROM (SELECT * FROM anuncio_itens WHERE anuncio_id = a.id ORDER BY ordem)) AS itens,
              (SELECT json_group_array(id) FROM
                 (SELECT id FROM anuncio_fotos WHERE anuncio_id = a.id ORDER BY em, rowid)) AS fotos,
              COALESCE(a.ceg_item_id, a.pedido_id) AS ref_id,
              (SELECT json_object('id', m.id, 'nome', m.nome, 'logo', m.logo_key,
                  'trancada', m.trancada, 'participo', ${participa("m.id")("?1")},
                  'joiner', ${ehJoiner("?1")("m.id")}, 'vale', ${REPASSE_VALE},
                  'origem', CASE WHEN a.pedido_id IS NOT NULL THEN 'mercari'
                    ELSE (SELECT CASE c.avulsos WHEN 1 THEN 'item avulso' ELSE c.nome END
                            FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id WHERE i.id = a.ceg_item_id) END,
                  'etapa', (SELECT CASE c.avulsos WHEN 1 THEN ${ETAPA_AVULSO} ELSE c.status END
                              FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
                              LEFT JOIN itens_banco b ON b.id = i.banco_id WHERE i.id = a.ceg_item_id))
                 FROM comunidades m WHERE m.id = ${COMUNIDADE_DO_REPASSE}) AS comunidade
         FROM anuncios a JOIN users u ON u.id = a.autor_id
        WHERE ${VISIVEL} AND (?3 IS NULL OR a.autor_id = ?3)
        ORDER BY a.criado_em DESC, a.id LIMIT ${MAX_NA_PAGINA}`,
    )
    .bind(user.id, ehAdmin(user), autorId)
    .all<AnuncioRow>();
  return results.map((r) => ({
    ...(r.meu_interesse ? { meuInteresse: meuInteresseDe(r.meu_interesse) } : {}),
    ...(r.interesses ? { interesses: interessesDe(r) } : {}),
    id: r.id,
    tipo: r.tipo,
    titulo: r.titulo,
    descricao: r.descricao ?? undefined,
    valor: r.valor_cents === null ? undefined : r.valor_cents / 100,
    itens: (
      JSON.parse(r.itens) as {
        id: string;
        nome: string;
        cents: number | null;
        status: StatusAnuncio;
      }[]
    ).map(({ cents, ...i }) => ({ ...i, valor: cents === null ? undefined : cents / 100 })),
    fotos: (JSON.parse(r.fotos) as string[]).map((id) => ({ id, url: `/api/anuncio-fotos/${id}` })),
    autor: { nome: r.nome, username: r.username, avatarUrl: r.avatar },
    meu: r.autor_id === user.id,
    whatsapp: r.telefone ?? undefined,
    contato: r.contato ?? undefined,
    criadoEm: r.criado_em,
    oculto: !!r.oculto_em,
    ...(r.comunidade ? { repasse: repasseDe(r, r.autor_id === user.id) } : {}),
  }));
}

function repasseDe(r: AnuncioRow, meu: boolean): RepasseAnunciado {
  const c = JSON.parse(r.comunidade!) as ComunidadeDoRepasse;
  return {
    comunidade: {
      id: c.id,
      nome: c.nome,
      logoUrl: urlDaLogo(c.logo),
      trancada: !!c.trancada,
    },
    participo: !!c.participo,
    souJoiner: !!c.joiner,
    // De que CEG é o item só interessa, e só aparece, dentro da comunidade
    ...(c.participo ? { origem: c.origem ?? undefined, etapa: c.etapa ?? undefined } : {}),
    ...(meu ? { refId: r.ref_id ?? undefined, fora: !c.vale } : {}),
  };
}

/** Só para a própria pessoa: o que ela escolheu, para poder editar. */
function meuInteresseDe(texto: string): NonNullable<Anuncio["meuInteresse"]> {
  const i = JSON.parse(texto) as { itens: string[]; telefone: number; contato: string | null };
  return { itens: i.itens, telefone: !!i.telefone, contato: i.contato ?? "" };
}

function interessesDe(r: AnuncioRow): Interesse[] {
  const nomes = new Map(
    (JSON.parse(r.itens) as { id: string; nome: string }[]).map((i) => [i.id, i.nome]),
  );
  return (
    JSON.parse(r.interesses ?? "[]") as {
      id: string;
      nome: string;
      username: string;
      avatar: string | null;
      itens: string[];
      contato: string | null;
      em: string;
      telefone: string | null;
    }[]
  )
    .map((x) => ({
      id: x.id,
      pessoa: { nome: x.nome, username: x.username, avatarUrl: x.avatar },
      itens: x.itens.flatMap((i) => nomes.get(i) ?? []),
      whatsapp: x.telefone ?? undefined,
      contato: x.contato ?? undefined,
      em: x.em,
    }))
    .sort((a, b) => b.em.localeCompare(a.em));
}

const listar = async ({ db, user }: Ctx) => json(await anunciosVisiveis(db, user));

/** Quem anunciou vê sempre as próprias fotos (a cópia dos dados aponta para elas). */
async function verFoto({ db, env, user, params }: Ctx) {
  const f = await db
    .prepare(
      `SELECT f.r2_key FROM anuncio_fotos f JOIN anuncios a ON a.id = f.anuncio_id
        WHERE f.id = ?3 AND (a.autor_id = ?1 OR ${VISIVEL})`,
    )
    .bind(user.id, ehAdmin(user), params["id"])
    .first<{ r2_key: string }>();
  if (!f) throw naoEncontrado();
  return servirArquivo(env, f.r2_key, { nome: "anuncio" });
}

// ── Quem anuncia ────────────────────────────────────────────────────────────

const valor = z
  .number()
  .min(0.01, "informe um valor maior que zero.")
  .max(100_000, "o valor é alto demais.");
const contato = z.string().trim().max(MAX_CONTATO, "o contato é longo demais.").default("");
const Schema = z
  .object({
    tipo: z.enum(["SET", "UNITARIO"]),
    titulo: z
      .string()
      .trim()
      .min(1, "dê um título para o anúncio.")
      .max(MAX_TITULO_ANUNCIO, "o título é longo demais."),
    descricao: z
      .string()
      .trim()
      .max(MAX_DESCRICAO_ANUNCIO, "a descrição é longa demais.")
      .default(""),
    valor: valor.optional(),
    itens: z
      .array(
        z.object({
          id: z.string().max(100).optional(),
          nome: z
            .string()
            .trim()
            .min(1, "dê um nome para cada item.")
            .max(MAX_NOME_ITEM, "o nome do item é longo demais."),
          valor: valor.optional(),
        }),
      )
      .min(1, "inclua pelo menos um item.")
      .max(MAX_ITENS_ANUNCIO, `são ${MAX_ITENS_ANUNCIO} itens no máximo por anúncio.`),
    contato,
  })
  .superRefine((d, ctx) => {
    const erro = (message: string) => ctx.addIssue({ code: "custom", message });
    if (d.tipo === "SET") {
      if (d.itens.length < 2) erro("um set tem pelo menos 2 itens.");
      if (!d.valor) erro("informe o valor do set.");
    } else if (d.itens.some((i) => !i.valor)) erro("informe o valor de cada item.");
  });
type Dados = z.infer<typeof Schema>;

/** O id do anúncio, se é da própria pessoa. */
async function meuAnuncio({ db, user, params }: Ctx): Promise<string> {
  const row = await db
    .prepare(`SELECT id FROM anuncios WHERE id = ? AND autor_id = ?`)
    .bind(params["id"], user.id)
    .first<{ id: string }>();
  if (!row) throw naoEncontrado();
  return row.id;
}

/** O joiner shop não é de nenhuma comunidade: a ação também não. */
const registrar = ({ db, user }: Ctx, texto: string, id: string) =>
  auditar(db, user, "COMUNIDADE", texto, id, null);

const EXISTE = `EXISTS (SELECT 1 FROM anuncios WHERE id = ? AND autor_id = ?)`;
const JA_EXCLUIDO = "este anúncio já foi excluído.";

async function conferirTelefone({ db, user }: Ctx): Promise<void> {
  const row = await db
    .prepare(`SELECT telefone FROM users WHERE id = ?`)
    .bind(user.id)
    .first<{ telefone: string | null }>();
  if (!row?.telefone) {
    throw new ErroHttp(400, "sua conta não tem telefone. cadastre em editar perfil.");
  }
}

const inserirItens = (
  db: D1Database,
  anuncioId: string,
  d: Dados,
  status: (id?: string) => StatusAnuncio,
) =>
  db
    .prepare(
      `INSERT INTO anuncio_itens (id, anuncio_id, ordem, nome, valor_cents, status)
       SELECT value ->> 'id', ?, key, value ->> 'nome', value ->> 'cents', value ->> 'status'
         FROM json_each(?)`,
    )
    .bind(
      anuncioId,
      JSON.stringify(
        d.itens.map((i) => ({
          id: i.id ?? novoId("ani"),
          nome: i.nome,
          cents: d.tipo === "SET" ? null : centavos(i.valor!),
          status: status(i.id),
        })),
      ),
    );

const colunas = (d: Dados) => [
  d.tipo,
  d.titulo,
  d.descricao || null,
  d.tipo === "SET" ? centavos(d.valor!) : null,
  d.contato || null,
];

async function criar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const lido = await corpo(request, Schema);
  const d = { ...lido, itens: lido.itens.map((i) => ({ ...i, id: undefined })) };
  const id = novoId("anu");
  await transacao(
    db,
    {
      sql: `(SELECT COUNT(*) FROM anuncios WHERE autor_id = ?) < ${MAX_ANUNCIOS}`,
      binds: [user.id],
    },
    `são ${MAX_ANUNCIOS} anúncios no máximo. exclua um antigo para criar outro.`,
    [
      db
        .prepare(
          `INSERT INTO anuncios (id, autor_id, criado_em, tipo, titulo, descricao,
                                 valor_cents, contato)
           VALUES (?,?,?,?,?,?,?,?)`,
        )
        .bind(id, user.id, agoraIso(), ...colunas(d)),
      inserirItens(db, id, d, () => "DISPONIVEL"),
      // Sem o título: a pessoa pode mudar ou excluir, e a cópia ficaria para trás
      registrar(ctx, "criou um anúncio no joiner shop", id),
    ],
  );
  return json({ id }, 201);
}

const RepasseSchema = z.object({
  origem: z.enum(["CLAIM", "MERCARI"]),
  refId: z.string().min(1).max(100),
  valor,
  descricao: Schema.shape.descricao,
  contato,
});

/** POST /api/anuncios/repasse: anuncia um item de minhas compras. O nome vem do registro. */
async function criarRepasse(ctx: Ctx) {
  const { db, user, request } = ctx;
  const d = await corpo(request, RepasseSchema);
  const coluna = d.origem === "CLAIM" ? "ceg_item_id" : "pedido_id";
  const item = await db
    .prepare(
      d.origem === "CLAIM"
        ? `SELECT i.nome, NULL AS itens FROM ceg_items i JOIN claims k ON k.id = i.claim_id
            WHERE i.id = ? AND k.joiner_id = ? AND i.status = 'CONFIRMADO'`
        : `SELECT NULL AS nome, ${itensJson("p.id")} AS itens FROM pedidos_mercari p
            WHERE p.id = ? AND p.joiner_id = ?`,
    )
    .bind(d.refId, user.id)
    .first<{ nome: string | null; itens: string | null }>();
  if (!item) throw naoEncontrado();
  const nome = (item.nome ?? resumoDosItens(item.itens)).slice(0, MAX_TITULO_ANUNCIO);
  const id = novoId("anu");
  await transacao(
    db,
    {
      sql: `(SELECT COUNT(*) FROM anuncios WHERE autor_id = ?2) < ${MAX_ANUNCIOS}
            AND ${PODE_REPASSAR[d.origem]("?1", "?2", ehJoiner("?2"))}
            AND NOT EXISTS (SELECT 1 FROM repasses WHERE ${coluna} = ?1 AND status = 'PENDENTE')
            AND NOT EXISTS (SELECT 1 FROM anuncios a JOIN anuncio_itens x ON x.anuncio_id = a.id
                 WHERE a.${coluna} = ?1 AND a.autor_id = ?2 AND x.status <> 'VENDIDO')`,
      binds: [d.refId, user.id],
    },
    `não dá para anunciar este repasse agora: o item precisa estar pago, fora de um envio, sem outro repasse em análise e sem anúncio. são ${MAX_ANUNCIOS} anúncios no máximo.`,
    [
      db
        .prepare(
          `INSERT INTO anuncios (id, autor_id, criado_em, tipo, titulo, descricao, contato, ${coluna})
           VALUES (?,?,?,'UNITARIO',?,?,?,?)`,
        )
        .bind(id, user.id, agoraIso(), nome, d.descricao || null, d.contato || null, d.refId),
      db
        .prepare(
          `INSERT INTO anuncio_itens (id, anuncio_id, ordem, nome, valor_cents) VALUES (?,?,0,?,?)`,
        )
        .bind(novoId("ani"), id, nome, centavos(d.valor)),
      registrar(ctx, "anunciou um repasse no joiner shop", id),
    ],
  );
  return json({ id }, 201);
}

async function editar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const id = await meuAnuncio(ctx);
  const lido = await corpo(request, Schema);
  const { results } = await db
    .prepare(
      `SELECT i.id, i.status, i.nome, a.titulo,
              COALESCE(a.ceg_item_id, a.pedido_id) IS NOT NULL AS repasse
         FROM anuncio_itens i JOIN anuncios a ON a.id = i.anuncio_id WHERE a.id = ?`,
    )
    .bind(id)
    .all<{ id: string; status: StatusAnuncio; nome: string; titulo: string; repasse: number }>();
  const [unico] = results;
  if (unico?.repasse) {
    // É o item da comunidade: só muda valor, descrição e contato
    const novo = lido.itens[0].valor;
    if (!novo) throw new ErroHttp(400, "informe o valor do item.");
    lido.tipo = "UNITARIO";
    lido.titulo = unico.titulo;
    lido.itens = [{ id: unico.id, nome: unico.nome, valor: novo }];
  }
  const antes = new Map(results.map((i) => [i.id, i.status]));
  // Id repetido ou de outro anúncio vira item novo
  const vistos = new Set<string>();
  const d = {
    ...lido,
    itens: lido.itens.map((i) => {
      const meu = i.id && antes.has(i.id) && !vistos.has(i.id) ? i.id : undefined;
      if (meu) vistos.add(meu);
      return { ...i, id: meu };
    }),
  };
  const situacoes = [...new Set(antes.values())];
  const doSet = situacoes.length === 1 ? situacoes[0] : "DISPONIVEL";
  await transacao(db, { sql: EXISTE, binds: [id, user.id] }, JA_EXCLUIDO, [
    db
      .prepare(
        `UPDATE anuncios SET tipo = ?, titulo = ?, descricao = ?, valor_cents = ?, contato = ?,
                editado_em = ? WHERE id = ?`,
      )
      .bind(...colunas(d), agoraIso(), id),
    db.prepare(`DELETE FROM anuncio_itens WHERE anuncio_id = ?`).bind(id),
    inserirItens(db, id, d, (item) =>
      d.tipo === "SET" ? doSet : (antes.get(item ?? "") ?? "DISPONIVEL"),
    ),
    registrar(ctx, "editou o próprio anúncio", id),
  ]);
  return json({ ok: true });
}

const StatusSchema = z.object({
  status: z.enum(STATUS_ANUNCIO),
  /** Obrigatório na venda por unidade; o set muda inteiro. */
  itemId: z.string().max(100).optional(),
});

async function mudarStatus(ctx: Ctx) {
  const { db, request } = ctx;
  const id = await meuAnuncio(ctx);
  const { status, itemId } = await corpo(request, StatusSchema);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM anuncios a JOIN anuncio_itens i ON i.anuncio_id = a.id
                     WHERE a.id = ?1 AND (a.tipo = 'SET' OR i.id = ?2))`,
      binds: [id, itemId ?? null],
    },
    "o anúncio mudou. recarregue a página.",
    [
      db
        .prepare(
          `UPDATE anuncio_itens SET status = ?1 WHERE anuncio_id = ?2
              AND (id = ?3 OR EXISTS (SELECT 1 FROM anuncios WHERE id = ?2 AND tipo = 'SET'))`,
        )
        .bind(status, id, itemId ?? null),
      registrar(ctx, "mudou a situação do próprio anúncio", id),
    ],
  );
  return json({ ok: true });
}

async function excluir(ctx: Ctx) {
  const { db, env, user } = ctx;
  const id = await meuAnuncio(ctx);
  const [fotos] = await transacao(db, { sql: EXISTE, binds: [id, user.id] }, JA_EXCLUIDO, [
    db.prepare(`DELETE FROM anuncio_fotos WHERE anuncio_id = ? RETURNING r2_key`).bind(id),
    db.prepare(`DELETE FROM anuncios WHERE id = ?`).bind(id),
    registrar(ctx, "excluiu o próprio anúncio", id),
  ]);
  await apagarFotos(env, chavesDe(fotos));
  return json({ ok: true });
}

async function incluirFotos(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const id = await meuAnuncio(ctx);
  const { arquivos } = await lerImagens(request, IMAGENS_POR_ENVIO);
  if (arquivos.length === 0) throw new ErroHttp(400, "escolha pelo menos uma imagem.");
  const novas = arquivos.map((arquivo) => {
    const foto = novoId("anf");
    return { id: foto, chave: `anuncios/${id}/${foto}`, arquivo };
  });
  const agora = agoraIso();
  await comArquivos(env, novas, () =>
    transacao(
      db,
      {
        sql: `${EXISTE} AND (SELECT COUNT(*) FROM anuncio_fotos WHERE anuncio_id = ?) + ? <= ${MAX_FOTOS_ANUNCIO}`,
        binds: [id, user.id, id, novas.length],
      },
      `são ${MAX_FOTOS_ANUNCIO} fotos no máximo por anúncio.`,
      novas.map((n) =>
        db
          .prepare(`INSERT INTO anuncio_fotos (id, anuncio_id, r2_key, em) VALUES (?,?,?,?)`)
          .bind(n.id, id, n.chave, agora),
      ),
    ),
  );
  return json({ ok: true }, 201);
}

async function excluirFoto({ db, env, user, params }: Ctx) {
  const r = await db
    .prepare(
      `DELETE FROM anuncio_fotos WHERE id = ?
          AND anuncio_id IN (SELECT id FROM anuncios WHERE autor_id = ?) RETURNING r2_key`,
    )
    .bind(params["id"], user.id)
    .all();
  const chaves = chavesDe(r);
  if (!chaves.length) throw naoEncontrado();
  await apagarFotos(env, chaves);
  return json({ ok: true });
}

// ── Quem quer comprar ───────────────────────────────────────────────────────

const InteresseSchema = z.object({
  itens: z.array(z.string().max(100)).max(MAX_ITENS_ANUNCIO).default([]),
  telefone: z.boolean(),
  contato,
});

/** O que vale para enviar e para editar: o anúncio aceita, os itens estão à venda e há um contato. */
async function conferirInteresse(ctx: Ctx) {
  const { db, user, params, request } = ctx;
  const d = await corpo(request, InteresseSchema);
  const a = await db
    .prepare(
      `SELECT a.id, a.autor_id, a.tipo, a.titulo,
              (${COMUNIDADE_DO_REPASSE} IS NULL
                OR ${participa(COMUNIDADE_DO_REPASSE)("?1")}) AS pode,
              (SELECT json_group_array(json_object('id', id, 'nome', nome)) FROM anuncio_itens
                WHERE anuncio_id = a.id AND status <> 'VENDIDO') AS itens
         FROM anuncios a WHERE a.id = ?3 AND ${VISIVEL}`,
    )
    .bind(user.id, 0, params["id"])
    .first<{
      id: string;
      autor_id: string;
      tipo: TipoAnuncio;
      titulo: string;
      pode: number;
      itens: string;
    }>();
  if (!a) throw naoEncontrado();
  if (a.autor_id === user.id) throw new ErroHttp(409, "este anúncio é seu.");
  if (!a.pode) throw new ErroHttp(409, "entre na comunidade deste item para ficar com o repasse.");
  const aVenda = JSON.parse(a.itens) as { id: string; nome: string }[];
  const escolhidos = a.tipo === "SET" ? [] : aVenda.filter((i) => d.itens.includes(i.id));
  if (a.tipo === "UNITARIO") {
    if (!d.itens.length) throw new ErroHttp(400, "escolha pelo menos um item.");
    if (escolhidos.length !== new Set(d.itens).size) {
      throw new ErroHttp(409, "um dos itens não está mais à venda. recarregue a página.");
    }
  }
  if (!d.telefone && !d.contato) throw new ErroHttp(400, "deixe um contato para quem vende.");
  if (d.telefone) await conferirTelefone(ctx);
  return {
    anuncio: a,
    itens: escolhidos.map((i) => i.id),
    oQue: escolhidos.length ? `${escolhidos.map((i) => i.nome).join(", ")}, de ` : "",
    telefone: d.telefone ? 1 : 0,
    contato: d.contato || null,
  };
}

/** Enviar e editar avisam quem vende: contam no mesmo limite. */
async function exigirRitmoDeInteresse({ db, user }: Ctx) {
  if (!(await tentar(db, `interesse:${user.id}`, LIMITES.interesse))) {
    throw new ErroHttp(429, "você mostrou interesse em muitos anúncios. tente de novo mais tarde.");
  }
}

/** POST /api/anuncios/:id/interesse: avisa quem vende, com o contato que a pessoa escolheu dar. */
async function mostrarInteresse(ctx: Ctx) {
  const { db, user } = ctx;
  const { anuncio: a, itens, oQue, telefone, contato } = await conferirInteresse(ctx);
  await exigirRitmoDeInteresse(ctx);
  try {
    await transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM anuncios a WHERE a.id = ? AND ${A_VENDA_NO_SHOP})`,
        binds: [a.id],
      },
      "este anúncio não está mais à venda.",
      [
        db
          .prepare(
            `INSERT INTO anuncio_interesses (id, anuncio_id, interessado_id, itens, telefone, contato, em)
             VALUES (?,?,?,?,?,?,?)`,
          )
          .bind(novoId("int"), a.id, user.id, JSON.stringify(itens), telefone, contato, agoraIso()),
        notificar(db, a.autor_id, {
          comunidadeId: null,
          tipo: "ANUNCIO_INTERESSE",
          titulo: "interesse no seu anúncio",
          mensagem: `${user.username} quer comprar ${oQue}“${a.titulo}”. abra para ver o contato e combinar a venda.`,
          link: `${ROTA_SHOP}?ver=meus`,
        }),
        registrar(ctx, "mostrou interesse em um anúncio", a.id),
      ],
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, "você já mostrou interesse neste anúncio.");
    throw e;
  }
  return json({ ok: true }, 201);
}

/** PATCH /api/anuncios/:id/interesse: muda os itens e o contato do próprio interesse. */
async function editarInteresse(ctx: Ctx) {
  const { db, user, params } = ctx;
  const atual = await db
    .prepare(
      `SELECT id, itens, telefone, contato FROM anuncio_interesses
        WHERE anuncio_id = ? AND interessado_id = ?`,
    )
    .bind(params["id"], user.id)
    .first<{ id: string; itens: string; telefone: number; contato: string | null }>();
  if (!atual) throw naoEncontrado();
  const { anuncio: a, itens, oQue, telefone, contato } = await conferirInteresse(ctx);
  const antes = JSON.parse(atual.itens) as string[];
  const mudouItens = antes.length !== itens.length || itens.some((i) => !antes.includes(i));
  const mudouContato = telefone !== atual.telefone || contato !== atual.contato;
  if (!mudouItens && !mudouContato) return json({ ok: true });
  await exigirRitmoDeInteresse(ctx);
  const mudancas = [
    mudouItens ? `agora quer ${oQue}“${a.titulo}”` : "",
    mudouContato ? `mudou o contato${mudouItens ? "" : ` no interesse em “${a.titulo}”`}` : "",
  ].filter(Boolean);
  await transacao(
    db,
    {
      // Igual ao que foi lido: dois envios ao mesmo tempo não avisam duas vezes
      sql: `EXISTS (SELECT 1 FROM anuncios a WHERE a.id = ? AND ${A_VENDA_NO_SHOP})
            AND EXISTS (SELECT 1 FROM anuncio_interesses
                         WHERE id = ? AND itens = ? AND telefone = ? AND contato IS ?)`,
      binds: [a.id, atual.id, atual.itens, atual.telefone, atual.contato],
    },
    "este anúncio não está mais à venda, ou seu interesse acabou de mudar. recarregue a página.",
    [
      db
        .prepare(`UPDATE anuncio_interesses SET itens = ?, telefone = ?, contato = ? WHERE id = ?`)
        .bind(JSON.stringify(itens), telefone, contato, atual.id),
      notificar(db, a.autor_id, {
        comunidadeId: null,
        tipo: "ANUNCIO_INTERESSE",
        titulo: "interesse atualizado",
        mensagem: `${user.username} ${mudancas.join(" e ")}. abra para ver.`,
        link: `${ROTA_SHOP}?ver=meus`,
      }),
      registrar(ctx, "editou o interesse em um anúncio", a.id),
    ],
  );
  return json({ ok: true });
}

/** DELETE /api/anuncios/:id/interesse: tira o próprio interesse, com o contato. */
async function tirarInteresse(ctx: Ctx) {
  const { db, user, params } = ctx;
  const { meta } = await db
    .prepare(`DELETE FROM anuncio_interesses WHERE anuncio_id = ? AND interessado_id = ?`)
    .bind(params["id"], user.id)
    .run();
  if (!meta.changes) throw naoEncontrado();
  await registrar(ctx, "tirou o interesse em um anúncio", params["id"]).run();
  return json({ ok: true });
}

// ── Administração ──────────────────────────────────────────────────────────

const mudarVisibilidade = (ocultar: boolean) => async (ctx: Ctx) => {
  const { db, user, params } = ctx;
  const a = await db
    .prepare(`SELECT id, autor_id, titulo FROM anuncios WHERE id = ?`)
    .bind(params["id"])
    .first<{ id: string; autor_id: string; titulo: string }>();
  if (!a) throw naoEncontrado();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM anuncios WHERE id = ? AND oculto_em IS ${ocultar ? "" : "NOT "}NULL)`,
      binds: [a.id],
    },
    ocultar ? "este anúncio já está oculto." : "este anúncio já está na página.",
    [
      db
        .prepare(`UPDATE anuncios SET oculto_em = ?, oculto_por_id = ? WHERE id = ?`)
        .bind(ocultar ? agoraIso() : null, ocultar ? user.id : null, a.id),
      registrar(
        ctx,
        ocultar ? "ocultou um anúncio do joiner shop" : "devolveu um anúncio ao joiner shop",
        a.id,
      ),
      notificar(db, a.autor_id, {
        comunidadeId: null,
        tipo: "MODERACAO",
        titulo: ocultar ? "seu anúncio foi ocultado" : "seu anúncio voltou",
        mensagem: ocultar
          ? `a administração da KNODORI tirou “${a.titulo}” do joiner shop. fale com o suporte, no menu da sua foto, para saber o motivo.`
          : `“${a.titulo}” aparece de novo no joiner shop.`,
        link: `${ROTA_SHOP}?ver=meus`,
      }),
    ],
  );
  return json({ ok: true });
};

export const rotasAnuncios = [
  rota("GET", "/api/anuncios", TODAS, listar),
  rota("POST", "/api/anuncios", PESSOAS, criar),
  rota("POST", "/api/anuncios/repasse", PESSOAS, criarRepasse),
  rota("PUT", "/api/anuncios/:id", PESSOAS, editar),
  rota("DELETE", "/api/anuncios/:id", PESSOAS, excluir),
  rota("POST", "/api/anuncios/:id/status", PESSOAS, mudarStatus),
  rota("POST", "/api/anuncios/:id/fotos", PESSOAS, incluirFotos),
  rota("POST", "/api/anuncios/:id/interesse", PESSOAS, mostrarInteresse),
  rota("PATCH", "/api/anuncios/:id/interesse", PESSOAS, editarInteresse),
  rota("DELETE", "/api/anuncios/:id/interesse", PESSOAS, tirarInteresse),
  rota("GET", "/api/anuncio-fotos/:id", TODAS, verFoto),
  rota("DELETE", "/api/anuncio-fotos/:id", PESSOAS, excluirFoto),
  rota("POST", "/api/anuncios/:id/ocultar", ["ADMIN"], mudarVisibilidade(true)),
  rota("POST", "/api/anuncios/:id/mostrar", ["ADMIN"], mudarVisibilidade(false)),
];
