/**
 * Joiner shopping: joiners anunciam itens pessoais, em set ou por unidade, para a própria comunidade.
 * A venda é combinada direto entre as pessoas. A equipe só pode tirar um anúncio da página. O telefone
 * de quem anuncia só sai do servidor se está visível na conta; o de quem mostra interesse, se a pessoa
 * marcou, e só para quem vende.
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
  type StatusAnuncio,
  type TipoAnuncio,
} from "../src/app/lib/anuncios";
import type { AuthUser } from "../src/app/lib/auth";
import { IMAGENS_POR_ENVIO } from "../src/app/lib/imagem-types";
import { LIMITES, tentar } from "./auth/limite";
import { auditar, avatarSql, centavos, notificar, novoId, transacao, violouUnique } from "./comum";
import { comArquivos, servirArquivo } from "./comprovantes";
import { comunidadeDaJoiner } from "./comunidade";
import { chavesDe } from "./feedbacks";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;
const MAX_NA_PAGINA = 300;

// ── Leitura ─────────────────────────────────────────────────────────────────

/**
 * SQL: quem vê o anúncio `a` (?1 = conta, ?2 = comunidade aberta, ?3 = 1 na equipe). O que foi todo
 * vendido só aparece para quem anunciou; o de quem saiu da comunidade ou foi suspenso, para ninguém.
 */
const VISIVEL = `(a.comunidade_id = ?2
  AND EXISTS (SELECT 1 FROM comunidade_joiners p JOIN users s ON s.id = p.joiner_id
               WHERE p.comunidade_id = a.comunidade_id AND p.joiner_id = a.autor_id
                 AND s.status = 'ATIVO')
  AND (a.autor_id = ?1 OR ((?3 = 1 OR a.oculto_em IS NULL)
    AND EXISTS (SELECT 1 FROM anuncio_itens i WHERE i.anuncio_id = a.id AND i.status <> 'VENDIDO'))))`;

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
}

/** Os anúncios que a conta pode ver em uma comunidade; com `autorId`, só os dessa pessoa. */
export async function anunciosVisiveis(
  db: D1Database,
  user: AuthUser,
  comunidadeId: string,
  autorId: string | null = null,
): Promise<Anuncio[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.autor_id, a.tipo, a.titulo, a.descricao, a.valor_cents, a.contato, a.criado_em,
              a.oculto_em, u.nome, u.username, ${avatarSql("u")} AS avatar,
              CASE u.telefone_visivel WHEN 1 THEN u.telefone END AS telefone,
              (SELECT itens FROM anuncio_interesses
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
                 (SELECT id FROM anuncio_fotos WHERE anuncio_id = a.id ORDER BY em, rowid)) AS fotos
         FROM anuncios a JOIN users u ON u.id = a.autor_id
        WHERE ${VISIVEL} AND (?4 IS NULL OR a.autor_id = ?4)
        ORDER BY a.criado_em DESC, a.id LIMIT ${MAX_NA_PAGINA}`,
    )
    .bind(user.id, comunidadeId, user.role === "GOM" ? 1 : 0, autorId)
    .all<AnuncioRow>();
  return results.map((r) => ({
    ...(r.meu_interesse
      ? { meuInteresse: { itens: JSON.parse(r.meu_interesse) as string[] } }
      : {}),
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
  }));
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

async function listar({ db, user }: Ctx) {
  const id = user.role === "GOM" ? comunidadeDaSessao(user) : await comunidadeDaJoiner(db, user);
  return json(id ? await anunciosVisiveis(db, user, id) : []);
}

/** Quem anunciou vê sempre as próprias fotos (a cópia dos dados aponta para elas). */
async function verFoto({ db, env, user, params }: Ctx) {
  const id = user.role === "GOM" ? comunidadeDaSessao(user) : await comunidadeDaJoiner(db, user);
  const f = await db
    .prepare(
      `SELECT f.r2_key FROM anuncio_fotos f JOIN anuncios a ON a.id = f.anuncio_id
        WHERE f.id = ?4 AND (a.autor_id = ?1 OR ${VISIVEL})`,
    )
    .bind(user.id, id ?? "", user.role === "GOM" ? 1 : 0, params["id"])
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

/** A comunidade em que a pessoa pode anunciar. */
async function minhaComunidade({ db, user }: Ctx): Promise<string> {
  const id = await comunidadeDaJoiner(db, user);
  if (!id) throw new ErroHttp(403, "você não participa mais desta comunidade.");
  return id;
}

/** O anúncio da própria pessoa, na comunidade aberta. */
async function meuAnuncio(ctx: Ctx): Promise<{ id: string; comunidadeId: string }> {
  const comunidadeId = await minhaComunidade(ctx);
  const row = await ctx.db
    .prepare(`SELECT id FROM anuncios WHERE id = ? AND autor_id = ? AND comunidade_id = ?`)
    .bind(ctx.params["id"], ctx.user.id, comunidadeId)
    .first<{ id: string }>();
  if (!row) throw naoEncontrado();
  return { id: row.id, comunidadeId };
}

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
  const comunidadeId = await minhaComunidade(ctx);
  const id = novoId("anu");
  await transacao(
    db,
    {
      sql: `(SELECT COUNT(*) FROM anuncios WHERE autor_id = ? AND comunidade_id = ?) < ${MAX_ANUNCIOS}`,
      binds: [user.id, comunidadeId],
    },
    `são ${MAX_ANUNCIOS} anúncios no máximo. exclua um antigo para criar outro.`,
    [
      db
        .prepare(
          `INSERT INTO anuncios (id, comunidade_id, autor_id, criado_em, tipo, titulo, descricao,
                                 valor_cents, contato)
           VALUES (?,?,?,?,?,?,?,?,?)`,
        )
        .bind(id, comunidadeId, user.id, agoraIso(), ...colunas(d)),
      inserirItens(db, id, d, () => "DISPONIVEL"),
      // Sem o título: a pessoa pode mudar ou excluir, e a cópia ficaria para trás
      auditar(db, user, "COMUNIDADE", "criou um anúncio no joiner shopping", id, comunidadeId),
    ],
  );
  return json({ id }, 201);
}

async function editar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { id, comunidadeId } = await meuAnuncio(ctx);
  const lido = await corpo(request, Schema);
  const { results } = await db
    .prepare(`SELECT id, status FROM anuncio_itens WHERE anuncio_id = ?`)
    .bind(id)
    .all<{ id: string; status: StatusAnuncio }>();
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
    auditar(db, user, "COMUNIDADE", "editou o próprio anúncio", id, comunidadeId),
  ]);
  return json({ ok: true });
}

const StatusSchema = z.object({
  status: z.enum(STATUS_ANUNCIO),
  /** Obrigatório na venda por unidade; o set muda inteiro. */
  itemId: z.string().max(100).optional(),
});

async function mudarStatus(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { id, comunidadeId } = await meuAnuncio(ctx);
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
      auditar(db, user, "COMUNIDADE", "mudou a situação do próprio anúncio", id, comunidadeId),
    ],
  );
  return json({ ok: true });
}

async function excluir(ctx: Ctx) {
  const { db, env, user } = ctx;
  const { id, comunidadeId } = await meuAnuncio(ctx);
  const [fotos] = await transacao(db, { sql: EXISTE, binds: [id, user.id] }, JA_EXCLUIDO, [
    db.prepare(`DELETE FROM anuncio_fotos WHERE anuncio_id = ? RETURNING r2_key`).bind(id),
    db.prepare(`DELETE FROM anuncios WHERE id = ?`).bind(id),
    auditar(db, user, "COMUNIDADE", "excluiu o próprio anúncio", id, comunidadeId),
  ]);
  await apagarFotos(env, chavesDe(fotos));
  return json({ ok: true });
}

async function incluirFotos(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const { id, comunidadeId } = await meuAnuncio(ctx);
  const { arquivos } = await lerImagens(request, IMAGENS_POR_ENVIO);
  if (arquivos.length === 0) throw new ErroHttp(400, "escolha pelo menos uma imagem.");
  const novas = arquivos.map((arquivo) => {
    const foto = novoId("anf");
    return { id: foto, chave: `anuncios/${comunidadeId}/${foto}`, arquivo };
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

/** POST /api/anuncios/:id/interesse: avisa quem vende, com o contato que a pessoa escolheu dar. */
async function mostrarInteresse(ctx: Ctx) {
  const { db, user, params, request } = ctx;
  const d = await corpo(request, InteresseSchema);
  const comunidadeId =
    user.role === "GOM" ? comunidadeDaSessao(user) : await comunidadeDaJoiner(db, user);
  const a = await db
    .prepare(
      `SELECT a.id, a.autor_id, a.tipo, a.titulo,
              (SELECT json_group_array(json_object('id', id, 'nome', nome)) FROM anuncio_itens
                WHERE anuncio_id = a.id AND status <> 'VENDIDO') AS itens
         FROM anuncios a WHERE a.id = ?4 AND a.oculto_em IS NULL AND ${VISIVEL}`,
    )
    .bind(user.id, comunidadeId ?? "", user.role === "GOM" ? 1 : 0, params["id"])
    .first<{ id: string; autor_id: string; tipo: TipoAnuncio; titulo: string; itens: string }>();
  if (!a) throw naoEncontrado();
  if (a.autor_id === user.id) throw new ErroHttp(409, "este anúncio é seu.");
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
  if (!(await tentar(db, `interesse:${user.id}`, LIMITES.interesse))) {
    throw new ErroHttp(429, "você mostrou interesse em muitos anúncios. tente de novo mais tarde.");
  }
  const oQue = escolhidos.length ? `${escolhidos.map((i) => i.nome).join(", ")}, de ` : "";
  try {
    await transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM anuncios a JOIN anuncio_itens i ON i.anuncio_id = a.id
                       WHERE a.id = ? AND a.oculto_em IS NULL AND i.status <> 'VENDIDO')`,
        binds: [a.id],
      },
      "este anúncio não está mais à venda.",
      [
        db
          .prepare(
            `INSERT INTO anuncio_interesses (id, anuncio_id, interessado_id, itens, telefone, contato, em)
             VALUES (?,?,?,?,?,?,?)`,
          )
          .bind(
            novoId("int"),
            a.id,
            user.id,
            JSON.stringify(escolhidos.map((i) => i.id)),
            d.telefone ? 1 : 0,
            d.contato || null,
            agoraIso(),
          ),
        notificar(db, a.autor_id, {
          comunidadeId,
          tipo: "PEDIDO_NOVO",
          titulo: "interesse no seu anúncio",
          mensagem: `${user.username} quer comprar ${oQue}“${a.titulo}”. abra para ver o contato e combinar a venda.`,
          link: "/shopping?ver=meus",
        }),
        auditar(
          db,
          user,
          "COMUNIDADE",
          "mostrou interesse em um anúncio",
          a.id,
          comunidadeId ?? undefined,
        ),
      ],
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, "você já mostrou interesse neste anúncio.");
    throw e;
  }
  return json({ ok: true }, 201);
}

/** DELETE /api/anuncios/:id/interesse: tira o próprio interesse, com o contato. */
async function tirarInteresse({ db, user, params }: Ctx) {
  const { meta } = await db
    .prepare(`DELETE FROM anuncio_interesses WHERE anuncio_id = ? AND interessado_id = ?`)
    .bind(params["id"], user.id)
    .run();
  if (!meta.changes) throw naoEncontrado();
  await auditar(db, user, "COMUNIDADE", "tirou o interesse em um anúncio", params["id"]).run();
  return json({ ok: true });
}

// ── Equipe ──────────────────────────────────────────────────────────────────

const mudarVisibilidade = (ocultar: boolean) => async (ctx: Ctx) => {
  const { db, user, params } = ctx;
  const comunidadeId = comunidadeDaSessao(user);
  const a = await db
    .prepare(`SELECT id, autor_id, titulo FROM anuncios WHERE id = ? AND comunidade_id = ?`)
    .bind(params["id"], comunidadeId)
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
      auditar(
        db,
        user,
        "COMUNIDADE",
        ocultar
          ? "ocultou um anúncio do joiner shopping"
          : "devolveu um anúncio ao joiner shopping",
        a.id,
      ),
      notificar(db, a.autor_id, {
        comunidadeId,
        tipo: "MODERACAO",
        titulo: ocultar ? "seu anúncio foi ocultado" : "seu anúncio voltou",
        mensagem: ocultar
          ? `a equipe tirou “${a.titulo}” do joiner shopping. fale com ela pelo chat para saber o motivo.`
          : `“${a.titulo}” aparece de novo no joiner shopping.`,
        link: "/shopping",
      }),
    ],
  );
  return json({ ok: true });
};

export const rotasAnuncios = [
  rota("GET", "/api/anuncios", EQUIPE_E_JOINER, listar),
  rota("POST", "/api/anuncios", ["JOINER"], criar),
  rota("PUT", "/api/anuncios/:id", ["JOINER"], editar),
  rota("DELETE", "/api/anuncios/:id", ["JOINER"], excluir),
  rota("POST", "/api/anuncios/:id/status", ["JOINER"], mudarStatus),
  rota("POST", "/api/anuncios/:id/fotos", ["JOINER"], incluirFotos),
  rota("POST", "/api/anuncios/:id/interesse", EQUIPE_E_JOINER, mostrarInteresse),
  rota("DELETE", "/api/anuncios/:id/interesse", EQUIPE_E_JOINER, tirarInteresse),
  rota("GET", "/api/anuncio-fotos/:id", EQUIPE_E_JOINER, verFoto),
  rota("DELETE", "/api/anuncio-fotos/:id", ["JOINER"], excluirFoto),
  rota("POST", "/api/anuncios/:id/ocultar", ["GOM"], mudarVisibilidade(true)),
  rota("POST", "/api/anuncios/:id/mostrar", ["GOM"], mudarVisibilidade(false)),
];
