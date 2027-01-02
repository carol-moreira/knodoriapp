/**
 * Arquivos no R2 (binding ARQUIVOS), sempre pelo Worker: o bucket não é público e cada download
 * confere a sessão e o registro a que o arquivo pertence.
 */

import {
  COMPROVANTE_MAX_BYTES,
  type Comprovante,
  type ComprovanteTipo,
} from "../src/app/lib/comprovante";
import { fixarAtraso } from "./atraso";
import { auditar, autoria, notificarEquipe, novoId, transacao } from "./comum";
import { ErroHttp, json, naoEncontrado, type WorkerEnv } from "./http";
import { semMetadados } from "./metadados";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

export type ContextoComprovante =
  "CEG_ITEM" | "PEDIDO_MERCARI" | "COBRANCA_CAIXA" | "ENVIO" | "REPASSE" | "CEG_PAGAMENTO";

const MAX_POR_PAGAMENTO = 10;

export interface Arquivo {
  bytes: ArrayBuffer;
  nome: string;
  tipo: ComprovanteTipo;
}

/** Tipo pelo conteúdo (assinatura dos primeiros bytes), nunca pela extensão ou pelo header. */
function tipoReal(bytes: ArrayBuffer): ComprovanteTipo | null {
  const b = new Uint8Array(bytes.slice(0, 12));
  const txt = String.fromCharCode(...b);
  if (txt.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (txt.startsWith("RIFF") && txt.slice(8, 12) === "WEBP") return "image/webp";
  if (txt.startsWith("%PDF-")) return "application/pdf";
  return null;
}

/** Lê o multipart e valida cada arquivo do campo "arquivo". Toda imagem sai daqui sem metadados. */
export async function lerArquivos(
  request: Request,
  {
    max = 1,
    soImagens = false,
    maxPorImagem,
  }: { max?: number; soImagens?: boolean; maxPorImagem?: number } = {},
): Promise<{ arquivos: Arquivo[]; campos: Record<string, string> }> {
  const limite = COMPROVANTE_MAX_BYTES;
  const grande = maxPorImagem
    ? `imagem muito grande. máximo ${maxPorImagem / 1024 / 1024} MB por imagem.`
    : "arquivo grande demais — o limite é 25 MB.";
  // Só o que a rota pode aproveitar, e nunca mais que dois arquivos grandes na memória. Sem o tamanho
  // declarado não dá para recusar antes de ler tudo
  const total = Math.min((maxPorImagem ?? limite) * max, limite * 2);
  const tamanho = Number(request.headers.get("content-length") ?? NaN);
  if (!(tamanho <= total + 64 * 1024)) {
    throw new ErroHttp(413, grande);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new ErroHttp(400, "envie o arquivo em um formulário.");
  }
  const campos: Record<string, string> = {};
  const arquivos: Arquivo[] = [];
  for (const [chave, v] of form.entries()) {
    if (typeof v === "string") {
      campos[chave] = v;
      continue;
    }
    const f = v as File;
    if (chave !== "arquivo") continue;
    if (arquivos.length >= max) throw new ErroHttp(400, `envie no máximo ${max} arquivo(s).`);
    if (f.size === 0) throw new ErroHttp(400, "o arquivo está vazio.");
    if (f.size > (maxPorImagem ?? limite)) throw new ErroHttp(413, grande);
    const bytes = await f.arrayBuffer();
    const tipo = tipoReal(bytes);
    if (!tipo || (soImagens && tipo === "application/pdf")) {
      throw new ErroHttp(
        400,
        `formato não aceito — envie uma imagem (png, jpg, webp)${soImagens ? "." : " ou um PDF."}`,
      );
    }
    // eslint-disable-next-line no-control-regex
    const nome = f.name.replace(/[\x00-\x1f\x7f"\\/]/g, "_").slice(-120) || "arquivo";
    arquivos.push({ bytes: semMetadados(bytes, tipo), nome, tipo });
  }
  return { arquivos, campos };
}

/** Grava no R2, roda `gravar` (banco) e, se o banco recusar, apaga o que subiu. */
export async function comArquivos<T>(
  env: WorkerEnv,
  arquivos: { chave: string; arquivo: Arquivo }[],
  gravar: () => Promise<T>,
): Promise<T> {
  const chaves = arquivos.map((a) => a.chave);
  try {
    await Promise.all(
      arquivos.map((a) =>
        env.ARQUIVOS.put(a.chave, a.arquivo.bytes, {
          httpMetadata: { contentType: a.arquivo.tipo },
          customMetadata: { limpo: "1" },
        }),
      ),
    );
    return await gravar();
  } catch (e) {
    if (chaves.length) await env.ARQUIVOS.delete(chaves).catch(() => undefined);
    throw e;
  }
}

/** O arquivo de uma chave do banco: comprovante de vários itens tem uma cópia "#n" por item. */
const chaveDoArquivo = (chave: string) => chave.split("#")[0];

/** Imagem guardada antes de `lerArquivos` limpar tudo: os metadados saem na hora de servir. */
async function conteudo(obj: R2ObjectBody): Promise<ReadableStream | ArrayBuffer> {
  const tipo = obj.httpMetadata?.contentType ?? "";
  if (obj.customMetadata?.["limpo"] || !tipo.startsWith("image/")) return obj.body;
  const bytes = await obj.arrayBuffer();
  try {
    return semMetadados(bytes, tipo as ComprovanteTipo);
  } catch {
    return bytes; // fora do padrão: melhor o arquivo como veio do que um comprovante perdido
  }
}

export async function servirArquivo(
  env: WorkerEnv,
  chave: string,
  { nome, baixar = false }: { nome: string; baixar?: boolean },
): Promise<Response> {
  const obj = await env.ARQUIVOS.get(chaveDoArquivo(chave));
  if (!obj) throw naoEncontrado();
  return new Response(await conteudo(obj), {
    headers: {
      "content-type": obj.httpMetadata?.contentType ?? "application/octet-stream",
      "content-disposition": `${baixar ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(nome)}`,
      "cache-control": "private, max-age=600",
      "x-content-type-options": "nosniff",
    },
  });
}

/** INSERT do comprovante (o arquivo já está no R2 com a mesma chave). */
export const inserirComprovante = (
  { db, user }: Ctx,
  c: {
    id: string;
    chave: string;
    contexto: ContextoComprovante;
    refId: string;
    joinerId: string;
    arquivo: Arquivo;
  },
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO comprovantes (id, contexto, ref_id, joiner_id, nome, tipo, tamanho, r2_key, por_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      c.id,
      c.contexto,
      c.refId,
      c.joinerId,
      c.arquivo.nome,
      c.arquivo.tipo,
      c.arquivo.bytes.byteLength,
      c.chave,
      user.id,
    );

/**
 * Comprovantes de um contexto, agrupados por registro (e joiner, na cobrança da CEG).
 * `refs` é uma subconsulta com os ids que a sessão pode ver; `joinerId` limita aos dela.
 */
export async function comprovantesPorRef(
  db: D1Database,
  contexto: ContextoComprovante,
  refs: { sql: string; binds: unknown[] },
  joinerId?: string,
): Promise<Map<string, Comprovante[]>> {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.ref_id, c.joiner_id, c.nome, c.tipo, c.tamanho, c.em, c.por_id,
              u.nome AS por_nome, u.username AS por_username
         FROM comprovantes c JOIN users u ON u.id = c.por_id
        WHERE c.contexto = ? AND c.ref_id IN (${refs.sql}) ${joinerId ? "AND c.joiner_id = ?" : ""}
        ORDER BY c.em`,
    )
    .bind(contexto, ...refs.binds, ...(joinerId ? [joinerId] : []))
    .all<{
      id: string;
      ref_id: string;
      joiner_id: string;
      nome: string;
      tipo: ComprovanteTipo;
      tamanho: number;
      em: string;
      por_id: string;
      por_nome: string;
      por_username: string;
    }>();
  const mapa = new Map<string, Comprovante[]>();
  for (const r of results) {
    const chave = contexto === "COBRANCA_CAIXA" ? `${r.ref_id}|${r.joiner_id}` : r.ref_id;
    const c: Comprovante = {
      id: r.id,
      nome: r.nome,
      tipo: r.tipo,
      tamanho: r.tamanho,
      url: `/api/comprovantes/${r.id}`,
      por: autoria(r.por_id, r.por_nome, r.por_username, r.em)!,
    };
    mapa.set(chave, [...(mapa.get(chave) ?? []), c]);
  }
  return mapa;
}

interface Alvo {
  comunidade_id: string;
  joiner_id: string;
  rotulo: string;
}

/**
 * Pagamentos que recebem comprovante avulso: a consulta traz o registro (dono e comunidade) e
 * `aberto` diz se ele ainda espera pagamento. ?1 = id do registro, ?2 = joiner. `daJoiner`: o que
 * mais é preciso para ela mesma pagar.
 */
const ALVOS: Partial<
  Record<
    ContextoComprovante,
    { sql: string; aberto: string; daJoiner?: { sql: string; erro: string }; link: string }
  >
> = {
  CEG_ITEM: {
    sql: `SELECT c.comunidade_id, cl.joiner_id, '#' || i.codigo || ' ' || i.nome || ' · ' || c.nome AS rotulo
            FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id JOIN claims cl ON cl.id = i.claim_id
           WHERE i.id = ?1 AND cl.joiner_id = COALESCE(?2, cl.joiner_id)`,
    aberto: `EXISTS (SELECT 1 FROM ceg_items i JOIN claims cl ON cl.id = i.claim_id
              WHERE i.id = ?1 AND cl.joiner_id = ?2 AND i.abandonado = 0
                AND COALESCE(i.pagamento,'PENDENTE') = 'PENDENTE')`,
    link: "/cegs",
  },
  PEDIDO_MERCARI: {
    sql: `SELECT comunidade_id, joiner_id, 'pedido mercari' AS rotulo FROM pedidos_mercari
           WHERE id = ?1 AND joiner_id = COALESCE(?2, joiner_id)`,
    aberto: `EXISTS (SELECT 1 FROM pedidos_mercari WHERE id = ?1 AND joiner_id = ?2
                AND status IN ('PENDENTE','AGUARDANDO_PAGAMENTO'))`,
    daJoiner: {
      sql: `EXISTS (SELECT 1 FROM pedidos_mercari WHERE id = ?1 AND status <> 'PENDENTE')`,
      erro: "a equipe ainda não confirmou este pedido. o pagamento é liberado depois disso.",
    },
    link: "/fila",
  },
  COBRANCA_CAIXA: {
    sql: `SELECT c.comunidade_id, j.joiner_id, 'frete e taxas · ' || c.nome AS rotulo
            FROM ceg_cobranca_joiners j JOIN ceg_cobrancas b ON b.id = j.cobranca_id
            JOIN cegs c ON c.id = b.ceg_id WHERE b.id = ?1 AND j.joiner_id = ?2`,
    aberto: `EXISTS (SELECT 1 FROM ceg_cobranca_joiners
              WHERE cobranca_id = ?1 AND joiner_id = ?2 AND pago_em IS NULL)`,
    link: "/cegs",
  },
  ENVIO: {
    sql: `SELECT comunidade_id, joiner_id, 'frete do envio nacional' AS rotulo FROM envios
           WHERE id = ?1 AND joiner_id = COALESCE(?2, joiner_id)`,
    aberto: `EXISTS (SELECT 1 FROM envios WHERE id = ?1 AND joiner_id = ?2
                AND status = 'COTACAO_ENVIADA')`,
    link: "/envios",
  },
};

/** POST /api/comprovantes/:contexto/:ref — a joiner paga, ou a GOM anexa o que recebeu por fora. */
async function enviar(ctx: Ctx) {
  const { db, env, user, params, request, url } = ctx;
  const contexto = params["contexto"] as ContextoComprovante;
  const alvoSql = Object.hasOwn(ALVOS, contexto) ? ALVOS[contexto] : undefined;
  if (!alvoSql) throw naoEncontrado();
  const refId = params["ref"];
  const joinerPedida = user.role === "JOINER" ? user.id : url.searchParams.get("joiner");
  const alvo = await db.prepare(alvoSql.sql).bind(refId, joinerPedida).first<Alvo>();
  if (!alvo) throw naoEncontrado();
  if (user.role === "GOM" && alvo.comunidade_id !== comunidadeDaSessao(user)) throw naoEncontrado();

  const daJoiner = user.role === "JOINER" ? alvoSql.daJoiner : undefined;
  if (daJoiner && !(await db.prepare(`SELECT 1 WHERE ${daJoiner.sql}`).bind(refId).first())) {
    throw new ErroHttp(409, daJoiner.erro);
  }

  const { arquivos } = await lerArquivos(request);
  if (!arquivos[0]) throw new ErroHttp(400, "anexe o comprovante do pagamento.");
  const id = novoId("cmp");
  const chave = `comprovantes/${alvo.comunidade_id}/${id}`;
  await comArquivos(env, [{ chave, arquivo: arquivos[0] }], () =>
    transacao(
      db,
      {
        // ?1 e ?2 aparecem em `aberto`; os demais vêm depois
        sql: `${alvoSql.aberto} ${daJoiner ? `AND ${daJoiner.sql}` : ""} AND (SELECT COUNT(*) FROM comprovantes
                WHERE contexto = ?3 AND ref_id = ?1 AND joiner_id = ?2) < ${MAX_POR_PAGAMENTO}`,
        binds: [refId, alvo.joiner_id, contexto],
      },
      "este pagamento não espera comprovante.",
      [
        fixarAtraso(db, { joinerId: alvo.joiner_id, contexto, refs: [refId], porId: user.id }),
        inserirComprovante(ctx, {
          id,
          chave,
          contexto,
          refId,
          joinerId: alvo.joiner_id,
          arquivo: arquivos[0],
        }),
        auditar(
          db,
          user,
          "PAGAMENTO",
          `anexou o comprovante de ${alvo.rotulo}`,
          refId,
          alvo.comunidade_id,
        ),
        // Admin também envia o próprio pelo lado da equipe
        ...(alvo.joiner_id === user.id
          ? [
              notificarEquipe(db, alvo.comunidade_id, {
                tipo: "COMPROVANTE_ENVIADO",
                titulo: "comprovante para conferir",
                mensagem: `${user.username} enviou o comprovante: ${alvo.rotulo}.`,
                link: alvoSql.link,
              }),
            ]
          : []),
      ],
    ),
  );
  return json({ id }, 201);
}

/** Comunidade do registro a que o comprovante pertence. */
export const COMUNIDADE_DO_COMPROVANTE = `CASE k.contexto
  WHEN 'CEG_ITEM' THEN (SELECT c.comunidade_id FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id WHERE i.id = k.ref_id)
  WHEN 'PEDIDO_MERCARI' THEN (SELECT comunidade_id FROM pedidos_mercari WHERE id = k.ref_id)
  WHEN 'COBRANCA_CAIXA' THEN (SELECT c.comunidade_id FROM ceg_cobrancas b JOIN cegs c ON c.id = b.ceg_id WHERE b.id = k.ref_id)
  WHEN 'ENVIO' THEN (SELECT comunidade_id FROM envios WHERE id = k.ref_id)
  WHEN 'REPASSE' THEN (SELECT c.comunidade_id FROM repasses r JOIN cegs c ON c.id = r.ceg_id WHERE r.id = k.ref_id)
  WHEN 'CEG_PAGAMENTO' THEN (SELECT c.comunidade_id FROM ceg_pagamentos p JOIN cegs c ON c.id = p.ceg_id WHERE p.id = k.ref_id)
END`;

/** GET /api/comprovantes/:id — só a joiner do pagamento e a equipe da comunidade. */
async function baixar({ db, env, user, params, url }: Ctx) {
  const row = await db
    .prepare(
      `SELECT k.nome, k.r2_key, k.joiner_id, ${COMUNIDADE_DO_COMPROVANTE} AS comunidade_id
         FROM comprovantes k WHERE k.id = ?`,
    )
    .bind(params["id"])
    .first<{ nome: string; r2_key: string; joiner_id: string; comunidade_id: string | null }>();
  const pode =
    row &&
    (user.role === "JOINER"
      ? row.joiner_id === user.id
      : row.comunidade_id === comunidadeDaSessao(user));
  if (!pode) throw naoEncontrado();
  return servirArquivo(env, row.r2_key, {
    nome: row.nome,
    baixar: url.searchParams.has("baixar"),
  });
}

export const rotasComprovantes = [
  rota("POST", "/api/comprovantes/:contexto/:ref", ["GOM", "JOINER"], enviar),
  rota("GET", "/api/comprovantes/:id", ["GOM", "JOINER"], baixar),
];
