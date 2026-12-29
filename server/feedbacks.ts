/**
 * Feedbacks da comunidade: a joiner avalia cada item entregue, a equipe inclui imagens e pode
 * ocultar um feedback da galeria (nunca mudar o texto ou as estrelas). Só quem participa da
 * comunidade vê. As fotos ficam no R2, sem metadados.
 */

import { z } from "zod";
import type { AuthUser } from "../src/app/lib/auth";
import {
  FEEDBACKS_POR_PAGINA,
  MAX_IMAGENS_EQUIPE,
  MAX_TEXTO_FEEDBACK,
  type Feedback,
  type PaginaFeedbacks,
  type TipoFeedback,
} from "../src/app/lib/feedbacks-types";
import { MAX_IMAGEM_BYTES } from "../src/app/lib/mensagens-types";
import {
  auditar,
  autoria,
  avatarSql,
  notificarEquipe,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { comArquivos, lerArquivos, servirArquivo, type Arquivo } from "./comprovantes";
import { comunidadeDaJoiner } from "./comunidade";
import { ErroHttp, agoraIso, json, naoEncontrado, type WorkerEnv } from "./http";
import { semMetadados } from "./imagem";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;
const MAX_POR_PAGINA = 200;

/**
 * Condição SQL: o item `i` (envio_itens) do envio `e` espera feedback. Foi comprado e pago, é de
 * quem recebeu o pacote, já foi entregue, ainda não tem feedback e a conta segue na comunidade.
 */
export const ESPERA_FEEDBACK = `(e.status IN ('ENTREGUE','FEEDBACK_FEITO')
  AND EXISTS (SELECT 1 FROM comunidade_joiners p
               WHERE p.comunidade_id = e.comunidade_id AND p.joiner_id = e.joiner_id)
  AND EXISTS (SELECT 1 FROM vw_compras v WHERE v.origem = i.origem AND v.id = i.ref_id
               AND v.joiner_id = e.joiner_id AND v.pago)
  AND NOT EXISTS (SELECT 1 FROM feedbacks x
                   WHERE x.tipo = 'ITEM' AND x.origem = i.origem AND x.ref_id = i.ref_id))`;

// ── Leitura ─────────────────────────────────────────────────────────────────

interface FeedbackRow {
  id: string;
  comunidade_id: string;
  tipo: TipoFeedback;
  descricao: string | null;
  nota: number | null;
  texto: string | null;
  r2_key: string | null;
  por_id: string;
  em: string;
  editado_em: string | null;
  oculto_em: string | null;
}

interface FeedbackNaLista extends FeedbackRow {
  nome: string;
  username: string;
  avatar: string | null;
  oculto_por_id: string | null;
  o_nome: string | null;
  o_username: string | null;
}

/** `v` muda junto com a foto, para o navegador não mostrar a antiga. */
const urlDaFoto = (id: string, chave: string) =>
  `/api/feedbacks/${encodeURIComponent(id)}/foto?v=${chave.slice(-8)}`;

function paraFeedback(r: FeedbackNaLista, user: AuthUser): Feedback {
  return {
    id: r.id,
    tipo: r.tipo,
    nota: r.nota ?? undefined,
    texto: r.texto ?? undefined,
    item: r.descricao ?? undefined,
    foto: r.r2_key ? urlDaFoto(r.id, r.r2_key) : undefined,
    por: autoria(r.por_id, r.nome, r.username, r.em)!,
    avatarUrl: r.avatar ?? undefined,
    editado: !!r.editado_em,
    meu: r.por_id === user.id && r.tipo !== "EQUIPE",
    oculto: !!r.oculto_em,
    ocultoPor:
      user.role === "GOM"
        ? autoria(r.oculto_por_id, r.o_nome, r.o_username, r.oculto_em)
        : undefined,
  };
}

/**
 * GET /api/feedbacks?comunidade=&estrelas=&foto=1&ocultos=1&antes=&limite=
 * `comunidade` só vale para a joiner (a equipe vê a própria). `antes` é o `proximo` da página
 * anterior.
 */
async function listar({ db, user, url }: Ctx) {
  const q = url.searchParams;
  const equipe = user.role === "GOM";
  const comunidadeId = equipe
    ? comunidadeDaSessao(user)
    : await comunidadeDaJoiner(db, user, q.get("comunidade") ?? undefined);
  if (!comunidadeId) {
    return json({
      feedbacks: [],
      proximo: null,
      resumo: { total: 0, media: null, porEstrela: [0, 0, 0, 0, 0] },
    } satisfies PaginaFeedbacks);
  }

  const condicoes = ["f.comunidade_id = ?"];
  const binds: unknown[] = [comunidadeId];
  if (equipe) {
    condicoes.push(`f.oculto_em IS ${q.has("ocultos") ? "NOT " : ""}NULL`);
  } else {
    // Quem escreveu continua vendo o próprio feedback oculto, com o aviso
    condicoes.push("(f.oculto_em IS NULL OR f.por_id = ?)");
    binds.push(user.id);
  }
  const estrelas = Number(q.get("estrelas"));
  if (Number.isInteger(estrelas) && estrelas >= 1 && estrelas <= 5) {
    condicoes.push("f.nota = ?");
    binds.push(estrelas);
  }
  if (q.has("foto")) condicoes.push("f.r2_key IS NOT NULL");
  const [antesEm, antesId] = (q.get("antes") ?? "").split("|");
  if (antesEm && antesId) {
    condicoes.push("(f.em, f.id) < (?, ?)");
    binds.push(antesEm, antesId);
  }
  const pedido = Math.trunc(Number(q.get("limite")));
  const limite = pedido > 0 ? Math.min(pedido, MAX_POR_PAGINA) : FEEDBACKS_POR_PAGINA;

  const [lista, notas] = await Promise.all([
    db
      .prepare(
        `SELECT f.*, u.nome, u.username, ${avatarSql("u")} AS avatar,
                o.nome AS o_nome, o.username AS o_username
           FROM feedbacks f JOIN users u ON u.id = f.por_id
           LEFT JOIN users o ON o.id = f.oculto_por_id
          WHERE ${condicoes.join(" AND ")} ORDER BY f.em DESC, f.id DESC LIMIT ?`,
      )
      .bind(...binds, limite + 1)
      .all<FeedbackNaLista>(),
    db
      .prepare(
        `SELECT nota, COUNT(*) AS n FROM feedbacks
          WHERE comunidade_id = ? AND nota IS NOT NULL AND oculto_em IS NULL GROUP BY nota`,
      )
      .bind(comunidadeId)
      .all<{ nota: number; n: number }>(),
  ]);

  const pagina = lista.results.slice(0, limite);
  const ultimo = pagina.at(-1);
  const porEstrela = [0, 0, 0, 0, 0];
  for (const { nota, n } of notas.results) porEstrela[nota - 1] = n;
  const total = porEstrela.reduce((t, n) => t + n, 0);
  const soma = porEstrela.reduce((t, n, i) => t + n * (i + 1), 0);
  return json({
    feedbacks: pagina.map((r) => paraFeedback(r, user)),
    proximo: ultimo && lista.results.length > limite ? `${ultimo.em}|${ultimo.id}` : null,
    resumo: { total, media: total ? soma / total : null, porEstrela },
  } satisfies PaginaFeedbacks);
}

/** Feedback pelo id, sem conferir acesso: cada rota decide quem pode. */
async function buscar({ db, params }: Ctx): Promise<FeedbackRow> {
  const f = await db
    .prepare(`SELECT * FROM feedbacks WHERE id = ?`)
    .bind(params["id"])
    .first<FeedbackRow>();
  if (!f) throw naoEncontrado();
  return f;
}

/** GET /api/feedbacks/:id/foto — quem escreveu, a equipe e quem participa da comunidade. */
async function foto(ctx: Ctx) {
  const { db, env, user } = ctx;
  const f = await buscar(ctx);
  const participa = () =>
    db
      .prepare(`SELECT 1 FROM comunidade_joiners WHERE comunidade_id = ? AND joiner_id = ?`)
      .bind(f.comunidade_id, user.id)
      .first();
  const pode =
    f.por_id === user.id ||
    (user.role === "GOM"
      ? f.comunidade_id === comunidadeDaSessao(user)
      : !f.oculto_em && !!(await participa()));
  if (!pode || !f.r2_key) throw naoEncontrado();
  return servirArquivo(env, f.r2_key, { nome: "feedback" });
}

// ── Joiner ──────────────────────────────────────────────────────────────────

const DadosSchema = z.object({
  nota: z.coerce
    .number()
    .int("escolha de 1 a 5 estrelas.")
    .min(1, "escolha de 1 a 5 estrelas.")
    .max(5, "escolha de 1 a 5 estrelas."),
  texto: z.string().trim().max(MAX_TEXTO_FEEDBACK, "o comentário é longo demais.").default(""),
});
const NovoSchema = DadosSchema.extend({
  origem: z.enum(["MERCARI", "CLAIM"]),
  refId: z.string().min(1).max(100),
});
const EdicaoSchema = DadosSchema.extend({ removerFoto: z.string().optional() });

/** Imagens do formulário conferidas pelo conteúdo, com até 4 MB e sem metadados. */
async function lerImagens(request: Request, max: number) {
  const { arquivos, campos } = await lerArquivos(request, { max, soImagens: true });
  if (arquivos.some((a) => a.bytes.byteLength > MAX_IMAGEM_BYTES)) {
    throw new ErroHttp(413, "imagem muito grande. máximo 4 MB por imagem.");
  }
  const limpas = arquivos.map((a) => ({ ...a, bytes: semMetadados(a.bytes, a.tipo) }));
  return { arquivos: limpas, campos };
}

function validar<T extends z.ZodTypeAny>(schema: T, campos: unknown): z.infer<T> {
  const lido = schema.safeParse(campos);
  if (!lido.success) throw new ErroHttp(400, lido.error.issues[0]?.message ?? "entrada inválida.");
  return lido.data;
}

const guardar = (comunidadeId: string, arquivo: Arquivo) => ({
  chave: `feedbacks/${comunidadeId}/${novoId("fbi")}`,
  arquivo,
});

/** Apaga do R2 fotos que o banco já não usa. Uma falha fica no log, para apagar à mão. */
export const apagarFotos = async (env: WorkerEnv, chaves: string[]) => {
  if (chaves.length === 0) return;
  await env.ARQUIVOS.delete(chaves).catch((e) =>
    console.error("feedbacks: fotos que sobraram no R2", chaves, e),
  );
};

/** POST /api/feedbacks (multipart: origem, refId, nota, texto e uma foto opcional). */
async function criar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const { arquivos, campos } = await lerImagens(request, 1);
  const dados = validar(NovoSchema, campos);
  const item = await db
    .prepare(
      `SELECT i.envio_id, i.descricao, i.ceg_nome, e.comunidade_id, ${ESPERA_FEEDBACK} AS espera
         FROM envio_itens i JOIN envios e ON e.id = i.envio_id
        WHERE i.origem = ? AND i.ref_id = ? AND e.joiner_id = ?`,
    )
    .bind(dados.origem, dados.refId, user.id)
    .first<{
      envio_id: string;
      descricao: string;
      ceg_nome: string;
      comunidade_id: string;
      espera: number;
    }>();
  if (!item) throw naoEncontrado();
  const erro = "este item ainda não foi entregue, ou já tem um feedback.";
  if (!item.espera) throw new ErroHttp(409, erro);

  const id = novoId("fb");
  const agora = agoraIso();
  const fotos = arquivos.map((a) => guardar(item.comunidade_id, a));
  try {
    await comArquivos(env, fotos, () =>
      transacao(
        db,
        {
          sql: `EXISTS (SELECT 1 FROM envio_itens i JOIN envios e ON e.id = i.envio_id
                         WHERE i.origem = ? AND i.ref_id = ? AND e.joiner_id = ?
                           AND ${ESPERA_FEEDBACK})`,
          binds: [dados.origem, dados.refId, user.id],
        },
        erro,
        [
          db
            .prepare(
              `INSERT INTO feedbacks (id, comunidade_id, tipo, envio_id, origem, ref_id, descricao,
                                      nota, texto, r2_key, por_id, em)
               VALUES (?, ?, 'ITEM', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              item.comunidade_id,
              item.envio_id,
              dados.origem,
              dados.refId,
              `${item.descricao} · ${item.ceg_nome}`,
              dados.nota,
              dados.texto || null,
              fotos[0]?.chave ?? null,
              user.id,
              agora,
            ),
          // O primeiro feedback do pacote conclui o envio
          db
            .prepare(
              `INSERT INTO envio_eventos (id, envio_id, status, por_id, em)
               SELECT ?, id, 'FEEDBACK_FEITO', ?, ? FROM envios WHERE id = ? AND status = 'ENTREGUE'`,
            )
            .bind(novoId("eve"), user.id, agora, item.envio_id),
          db
            .prepare(
              `UPDATE envios SET status = 'FEEDBACK_FEITO' WHERE id = ? AND status = 'ENTREGUE'`,
            )
            .bind(item.envio_id),
          // Sem o comentário: a pessoa pode editar ou excluir, e a cópia ficaria para trás
          auditar(db, user, "ENVIO", `deu feedback de ${item.descricao}`, id, item.comunidade_id),
          notificarEquipe(db, item.comunidade_id, {
            tipo: "PACOTE_STATUS",
            titulo: `novo feedback: ${dados.nota} de 5 estrelas`,
            mensagem: `${user.username} avaliou ${item.descricao}.`,
            link: "/feedbacks",
          }),
        ],
      ),
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, erro);
    throw e;
  }
  return json({ id }, 201);
}

/** PUT /api/feedbacks/:id (multipart: nota, texto, removerFoto=1 ou uma foto nova). */
async function editar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const f = await buscar(ctx);
  if (f.por_id !== user.id || f.tipo === "EQUIPE") throw naoEncontrado();
  const { arquivos, campos } = await lerImagens(request, 1);
  const dados = validar(EdicaoSchema, campos);
  const fotos = arquivos.map((a) => guardar(f.comunidade_id, a));
  const chave = fotos[0]?.chave ?? (dados.removerFoto ? null : f.r2_key);
  await comArquivos(env, fotos, () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM feedbacks f JOIN comunidade_joiners p
                ON p.comunidade_id = f.comunidade_id AND p.joiner_id = f.por_id
               WHERE f.id = ? AND f.r2_key IS ?)`,
        binds: [f.id, f.r2_key],
      },
      "não deu para salvar: o feedback mudou, ou você não participa mais da comunidade.",
      [
        db
          .prepare(
            `UPDATE feedbacks SET nota = ?, texto = ?, r2_key = ?, editado_em = ? WHERE id = ?`,
          )
          .bind(dados.nota, dados.texto || null, chave, agoraIso(), f.id),
        auditar(db, user, "ENVIO", "editou o próprio feedback", f.id, f.comunidade_id),
      ],
    ),
  );
  if (f.r2_key && f.r2_key !== chave) await apagarFotos(env, [f.r2_key]);
  return json({ ok: true });
}

/** DELETE /api/feedbacks/:id — quem escreveu; nas imagens da equipe, qualquer pessoa da equipe. */
async function excluir(ctx: Ctx) {
  const { db, env, user } = ctx;
  const f = await buscar(ctx);
  const daEquipe = f.tipo === "EQUIPE";
  const pode = daEquipe
    ? user.role === "GOM" && f.comunidade_id === comunidadeDaSessao(user)
    : f.por_id === user.id;
  if (!pode) throw naoEncontrado();
  const [apagado] = await transacao(
    db,
    { sql: `EXISTS (SELECT 1 FROM feedbacks WHERE id = ?)`, binds: [f.id] },
    "este feedback já foi excluído.",
    [
      db.prepare(`DELETE FROM feedbacks WHERE id = ? RETURNING r2_key`).bind(f.id),
      auditar(
        db,
        user,
        daEquipe ? "COMUNIDADE" : "ENVIO",
        daEquipe ? "excluiu uma imagem dos feedbacks" : "excluiu o próprio feedback",
        f.id,
        f.comunidade_id,
      ),
    ],
  );
  await apagarFotos(env, chavesDe(apagado));
  return json({ ok: true });
}

/** Chaves das fotos no resultado de um `DELETE … RETURNING r2_key`. */
export const chavesDe = (r: D1Result): string[] =>
  (r.results as { r2_key: string | null }[]).flatMap((x) => x.r2_key ?? []);

// ── Equipe ──────────────────────────────────────────────────────────────────

/** POST /api/feedbacks/imagens (multipart, até 10): cada imagem vira um registro na galeria. */
async function incluirImagens(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const comunidadeId = comunidadeDaSessao(user);
  const { arquivos } = await lerImagens(request, MAX_IMAGENS_EQUIPE);
  if (arquivos.length === 0) throw new ErroHttp(400, "escolha pelo menos uma imagem.");
  const fotos = arquivos.map((a) => guardar(comunidadeId, a));
  const agora = agoraIso();
  await comArquivos(env, fotos, () =>
    db.batch([
      ...fotos.map((f) =>
        db
          .prepare(
            `INSERT INTO feedbacks (id, comunidade_id, tipo, r2_key, por_id, em)
             VALUES (?, ?, 'EQUIPE', ?, ?, ?)`,
          )
          .bind(novoId("fb"), comunidadeId, f.chave, user.id, agora),
      ),
      auditar(db, user, "COMUNIDADE", `incluiu ${fotos.length} imagem(ns) nos feedbacks`),
    ]),
  );
  return json({ ok: true }, 201);
}

/** Tira da galeria (ou devolve) um feedback de joiner. Texto e estrelas não mudam. */
const mudarVisibilidade = (ocultar: boolean) => async (ctx: Ctx) => {
  const { db, user } = ctx;
  const f = await buscar(ctx);
  if (f.comunidade_id !== comunidadeDaSessao(user) || f.tipo === "EQUIPE") throw naoEncontrado();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM feedbacks WHERE id = ? AND oculto_em IS ${ocultar ? "" : "NOT "}NULL)`,
      binds: [f.id],
    },
    ocultar ? "este feedback já está oculto." : "este feedback já está na galeria.",
    [
      db
        .prepare(`UPDATE feedbacks SET oculto_em = ?, oculto_por_id = ? WHERE id = ?`)
        .bind(ocultar ? agoraIso() : null, ocultar ? user.id : null, f.id),
      auditar(
        db,
        user,
        "COMUNIDADE",
        ocultar ? "ocultou um feedback da galeria" : "devolveu um feedback à galeria",
        f.id,
      ),
    ],
  );
  return json({ ok: true });
};

export const rotasFeedbacks = [
  rota("GET", "/api/feedbacks", EQUIPE_E_JOINER, listar),
  rota("POST", "/api/feedbacks", ["JOINER"], criar),
  rota("POST", "/api/feedbacks/imagens", ["GOM"], incluirImagens),
  rota("GET", "/api/feedbacks/:id/foto", EQUIPE_E_JOINER, foto),
  rota("PUT", "/api/feedbacks/:id", ["JOINER"], editar),
  rota("DELETE", "/api/feedbacks/:id", EQUIPE_E_JOINER, excluir),
  rota("POST", "/api/feedbacks/:id/ocultar", ["GOM"], mudarVisibilidade(true)),
  rota("POST", "/api/feedbacks/:id/mostrar", ["GOM"], mudarVisibilidade(false)),
];
