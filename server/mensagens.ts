/**
 * Mensagens diretas: uma conversa por joiner e comunidade. A equipe escreve com a conta de quem é
 * responsável (`autor_id`), e `enviado_por_id` guarda quem escreveu. `:lado` é sempre quem está do
 * outro lado: a joiner, para a equipe; a comunidade, para a joiner. Admin que compra na própria
 * comunidade fala com a equipe como qualquer joiner; quem é responsável, não, porque a conversa seria
 * com a própria conta.
 */

import { z } from "zod";
import {
  MAX_IMAGENS_MENSAGEM,
  MAX_MENSAGENS_LEITURA,
  MAX_TEXTO_MENSAGEM,
  type Conversa,
  type Mensagem,
} from "../src/app/lib/mensagens-types";
import { autoria, avatarSql, novoId, transacao, urlDaLogo, violouUnique } from "./comum";
import { exigirRitmo } from "./auth/limite";
import { comArquivos, servirArquivo } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { lerImagens } from "./imagem";
import { comunidadeAtiva, comunidadeDaSessao, desdeDe, idDoEnvio, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;

const PARTICIPA = `EXISTS (SELECT 1 FROM comunidade_joiners p
  WHERE p.comunidade_id = m.id AND p.joiner_id = j.id)`;

/** GET /api/conversas — joiner: só a da comunidade ativa, mesmo que ainda não tenha começado. */
async function conversas({ db, user }: Ctx) {
  const joiner = user.role === "JOINER";
  const { results } = await db
    .prepare(
      `SELECT ${joiner ? "m.id" : "o.id"} AS id, ${joiner ? "m.nome" : "o.nome"} AS nome, o.username,
              ${joiner ? "m.logo_key" : avatarSql("o")} AS avatar,
              ${PARTICIPA} AS ativa, u.texto, u.data, u.pedido_id,
              u.autor_id = j.id AS da_joiner,
              (SELECT COUNT(*) FROM mensagem_imagens i WHERE i.mensagem_id = u.id) AS imagens,
              (SELECT COUNT(*) FROM mensagens n WHERE n.conversa_id = c.id AND n.lida_em IS NULL
                  AND n.autor_id ${joiner ? "<>" : "="} j.id) AS nao_lidas
         FROM comunidades m JOIN users j
         LEFT JOIN conversas c ON c.comunidade_id = m.id AND c.joiner_id = j.id
         JOIN users o ON o.id = ${joiner ? "m.gom_id" : "j.id"}
         LEFT JOIN mensagens u ON u.id = (SELECT id FROM mensagens WHERE conversa_id = c.id
              ORDER BY data DESC, rowid DESC LIMIT 1)
        WHERE ${joiner ? `j.id = ? AND m.id = ? AND m.gom_id <> j.id AND (c.id IS NOT NULL OR ${PARTICIPA})` : "m.id = ? AND c.id IS NOT NULL"}
        ORDER BY u.data DESC, nome`,
    )
    .bind(...(joiner ? [user.id, comunidadeAtiva(user)] : [comunidadeDaSessao(user)]))
    .all<{
      id: string;
      nome: string;
      username: string;
      avatar: string | null;
      ativa: number;
      texto: string | null;
      data: string | null;
      pedido_id: string | null;
      da_joiner: number | null;
      imagens: number;
      nao_lidas: number;
    }>();
  return json(
    results.map((r): Conversa => ({
      id: r.id,
      nome: r.nome,
      username: r.username,
      // Para a joiner, a conversa é com a comunidade, não com quem é responsável
      avatarUrl: (joiner ? urlDaLogo(r.avatar) : r.avatar) ?? undefined,
      ativa: !!r.ativa,
      naoLidas: r.nao_lidas,
      ultima: r.data
        ? {
            texto: (r.texto ?? "").slice(0, 200),
            data: r.data,
            minha: !!r.da_joiner === joiner,
            imagens: r.imagens,
            sobrePedido: !!r.pedido_id,
          }
        : undefined,
    })),
  );
}

interface Par {
  comunidadeId: string;
  /** Conta de quem é responsável: a equipe escreve com ela. */
  gomId: string;
  joinerId: string;
  conversaId: string | null;
  ativa: boolean;
}

interface ParRow {
  id: string;
  gom_id: string;
  conversa_id: string | null;
  ativa: number;
}

/** Joiner (?1) e comunidade (?2) da conversa com `:lado`: um dos dois vem sempre da sessão. */
const chaveDoPar = ({ user, params }: Ctx) =>
  user.role === "GOM"
    ? { joinerId: params["lado"], comunidadeId: comunidadeDaSessao(user) }
    : { joinerId: user.id, comunidadeId: params["lado"] };

function consultaPar(ctx: Ctx): D1PreparedStatement {
  const k = chaveDoPar(ctx);
  return ctx.db
    .prepare(
      `SELECT m.id, m.gom_id, c.id AS conversa_id, ${PARTICIPA} AS ativa
         FROM comunidades m JOIN users j ON j.id = ?1
         LEFT JOIN conversas c ON c.comunidade_id = m.id AND c.joiner_id = j.id
        WHERE m.id = ?2`,
    )
    .bind(k.joinerId, k.comunidadeId);
}

/** Os dois lados da conversa, ou 404 se a sessão não tem relação com `:lado`. */
const par = async (ctx: Ctx): Promise<Par> => lerPar(ctx, await consultaPar(ctx).first<ParRow>());

function lerPar(ctx: Ctx, r: ParRow | null | undefined): Par {
  const { joinerId } = chaveDoPar(ctx);
  if (!r || r.gom_id === joinerId || (!r.ativa && !r.conversa_id)) throw naoEncontrado();
  return {
    comunidadeId: r.id,
    gomId: r.gom_id,
    joinerId,
    conversaId: r.conversa_id,
    ativa: !!r.ativa,
  };
}

interface MensagemRow {
  id: string;
  autor_id: string;
  texto: string;
  data: string;
  pedido_id: string | null;
  lida_em: string | null;
  enviado_por_id: string | null;
  nome: string | null;
  username: string | null;
  imagens: string;
}

const MENSAGEM_SQL = `SELECT m.id, m.autor_id, m.texto, m.data, m.pedido_id, m.lida_em,
         m.enviado_por_id, u.nome, u.username,
         (SELECT json_group_array(id) FROM (SELECT id FROM mensagem_imagens
           WHERE mensagem_id = m.id ORDER BY ordem)) AS imagens
    FROM mensagens m LEFT JOIN users u ON u.id = m.enviado_por_id`;

/** Tudo o que não é da joiner foi a equipe que escreveu. */
function lerMensagem(m: MensagemRow, joinerId: string, { user }: Ctx): Mensagem {
  const daJoiner = m.autor_id === joinerId;
  const imagens = (JSON.parse(m.imagens) as string[]).map((i) => `/api/mensagens/imagens/${i}`);
  return {
    id: m.id,
    minha: daJoiner !== (user.role === "GOM"),
    texto: m.texto,
    data: m.data,
    pedidoId: m.pedido_id ?? undefined,
    imagens: imagens.length ? imagens : undefined,
    lida: !!m.lida_em,
    // Quem da equipe escreveu, para os dois lados; a própria pessoa não precisa se ver
    enviadoPor:
      !daJoiner && m.enviado_por_id !== user.id
        ? autoria(m.enviado_por_id, m.nome, m.username, m.data)
        : undefined,
  };
}

/**
 * GET /api/conversas/:lado/mensagens — as mais recentes, em ordem cronológica; com `?desde=`,
 * só as que chegaram desse instante em diante, mais a última do próprio lado que já foi lida (é por
 * ela que a tela sabe até onde o outro lado leu). O acesso é conferido na mesma ida ao banco.
 */
async function mensagens(ctx: Ctx) {
  const { db } = ctx;
  const k = chaveDoPar(ctx);
  const desde = desdeDe(ctx);
  const doMeuLado = `autor_id ${ctx.user.role === "GOM" ? "<>" : "="} ?1`;
  const [lados, lista, lida] = await db.batch([
    consultaPar(ctx),
    db
      .prepare(
        `${MENSAGEM_SQL}
          WHERE m.conversa_id = (SELECT id FROM conversas
                                  WHERE joiner_id = ?1 AND comunidade_id = ?2)
            AND m.data >= ?3
          ORDER BY m.data DESC, m.rowid DESC LIMIT ${MAX_MENSAGENS_LEITURA}`,
      )
      .bind(k.joinerId, k.comunidadeId, desde),
    ...(desde
      ? [
          db
            .prepare(
              `${MENSAGEM_SQL} WHERE m.id = (SELECT id FROM mensagens
                 WHERE conversa_id = (SELECT id FROM conversas
                                       WHERE joiner_id = ?1 AND comunidade_id = ?2)
                   AND ${doMeuLado} AND lida_em IS NOT NULL ORDER BY data DESC LIMIT 1)`,
            )
            .bind(k.joinerId, k.comunidadeId),
        ]
      : []),
  ]);
  const p = lerPar(ctx, lados.results[0] as ParRow | undefined);
  return json(
    comUltimaLida(lista.results as MensagemRow[], lida?.results as MensagemRow[]).map((m) =>
      lerMensagem(m, p.joinerId, ctx),
    ),
  );
}

/** Leitura incremental (da mais nova para a mais antiga) em ordem, com a última lida se faltar. */
export function comUltimaLida<M extends { id: string }>(lista: M[], lida: M[] = []): M[] {
  const antes = lida.filter((l) => !lista.some((m) => m.id === l.id));
  return [...antes, ...lista.reverse()];
}

const EnvioSchema = z.object({
  envioId: idDoEnvio,
  texto: z.string().trim().max(MAX_TEXTO_MENSAGEM, "a mensagem é longa demais.").default(""),
  pedidoId: z.string().max(100).optional(),
});

/** Formulário de uma mensagem (diretas e suporte), com o resumo que vai no aviso. */
export async function lerEnvio(request: Request) {
  const { arquivos, campos } = await lerImagens(request, MAX_IMAGENS_MENSAGEM);
  const lido = EnvioSchema.safeParse(campos);
  if (!lido.success) throw new ErroHttp(400, lido.error.issues[0].message);
  const { texto } = lido.data;
  const n = arquivos.length;
  if (!texto && n === 0) throw new ErroHttp(400, "escreva uma mensagem.");
  const resumo = texto
    ? texto.length > 90
      ? `${texto.slice(0, 90)}…`
      : texto
    : `${n} ${n > 1 ? "imagens" : "imagem"}`;
  return { ...lido.data, arquivos, resumo };
}

/**
 * POST /api/conversas/:lado/mensagens (multipart: envioId, texto, pedidoId, até 4 imagens).
 * Devolve a mensagem gravada. Repetir o `envioId` (a resposta se perdeu no caminho) não duplica.
 */
async function enviar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const p = await par(ctx);
  const fora = "vocês não estão mais na mesma comunidade.";
  if (!p.ativa) throw new ErroHttp(409, fora);
  await exigirRitmo(db, user.id, "mensagem");
  const { texto, pedidoId, envioId, arquivos, resumo } = await lerEnvio(request);
  if (pedidoId) {
    const pedido = await db
      .prepare(`SELECT 1 FROM pedidos_mercari WHERE id = ? AND joiner_id = ? AND comunidade_id = ?`)
      .bind(pedidoId, p.joinerId, p.comunidadeId)
      .first();
    if (!pedido) throw naoEncontrado();
  }

  const equipe = user.role === "GOM";
  const meuLado = equipe ? p.gomId : p.joinerId;
  const id = envioId ? `msg_${envioId}` : novoId("msg");
  const gravada = db.prepare(`${MENSAGEM_SQL} WHERE m.id = ?`).bind(id);
  const imagens = arquivos.map((arquivo) => {
    const imagemId = novoId("img");
    return { id: imagemId, chave: `mensagens/${p.comunidadeId}/${imagemId}`, arquivo };
  });
  const link = `/mensagens?com=${encodeURIComponent(equipe ? p.comunidadeId : p.joinerId)}`;
  // Quem recebe: a joiner ou cada pessoa da equipe, menos quem escreveu
  const destino = equipe
    ? { sql: `SELECT ? AS id`, binds: [p.joinerId] }
    : {
        sql: `SELECT user_id AS id FROM comunidade_membros
               WHERE comunidade_id = ? AND status = 'ATIVO'
                 AND user_id IN (SELECT id FROM users WHERE role = 'GOM')
                 AND user_id <> ?`,
        binds: [p.comunidadeId, p.joinerId],
      };
  const gravar = () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM comunidade_joiners WHERE comunidade_id = ? AND joiner_id = ?)`,
        binds: [p.comunidadeId, p.joinerId],
      },
      fora,
      [
        db
          .prepare(
            `INSERT OR IGNORE INTO conversas (id, joiner_id, comunidade_id) VALUES (?, ?, ?)`,
          )
          .bind(novoId("conv"), p.joinerId, p.comunidadeId),
        db
          .prepare(
            `INSERT INTO mensagens (id, conversa_id, autor_id, texto, data, pedido_id, enviado_por_id)
             SELECT ?, id, ?, ?, ?, ?, ? FROM conversas WHERE joiner_id = ? AND comunidade_id = ?`,
          )
          .bind(
            id,
            meuLado,
            texto,
            agoraIso(),
            pedidoId ?? null,
            user.id,
            p.joinerId,
            p.comunidadeId,
          ),
        ...imagens.map((i, ordem) =>
          db
            .prepare(
              `INSERT INTO mensagem_imagens (id, mensagem_id, r2_key, ordem) VALUES (?, ?, ?, ?)`,
            )
            .bind(i.id, id, i.chave, ordem),
        ),
        // Um aviso por conversa: o novo toma o lugar do que ainda não foi lido
        db
          .prepare(
            `DELETE FROM notifications WHERE type = 'MENSAGEM' AND read_at IS NULL
                AND link_url = ? AND comunidade_id = ? AND user_id IN (${destino.sql})`,
          )
          .bind(link, p.comunidadeId, ...destino.binds),
        db
          .prepare(
            `INSERT INTO notifications (id, user_id, role, type, title, message, link_url,
                                        comunidade_id)
             SELECT 'ntf_' || lower(hex(randomblob(16))), d.id, ?, 'MENSAGEM',
                    'nova mensagem de ' || (SELECT username FROM users WHERE id = ?) || '', ?, ?, ?
               FROM (${destino.sql}) d`,
          )
          .bind(equipe ? "JOINER" : "GOM", user.id, resumo, link, p.comunidadeId, ...destino.binds),
        gravada,
      ],
    );
  try {
    const r = await comArquivos(env, imagens, gravar);
    return json(lerMensagem(r.at(-1)!.results[0] as MensagemRow, p.joinerId, ctx), 201);
  } catch (e) {
    if (!envioId || !violouUnique(e, "mensagens.id")) throw e;
    // Já chegou na primeira tentativa. Só devolve se for mesmo desta conta, nesta conversa
    const ja = await db
      .prepare(
        `${MENSAGEM_SQL} WHERE m.id = ? AND m.enviado_por_id = ? AND m.conversa_id =
           (SELECT id FROM conversas WHERE joiner_id = ? AND comunidade_id = ?)`,
      )
      .bind(id, user.id, p.joinerId, p.comunidadeId)
      .first<MensagemRow>();
    if (!ja) throw naoEncontrado();
    return json(lerMensagem(ja, p.joinerId, ctx));
  }
}

const LidasSchema = z.object({ ate: z.string().datetime() });

/** POST /api/conversas/:lado/lidas — `ate` é a data da última mensagem que estava na tela. */
async function marcarLidas(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { ate } = await corpo(request, LidasSchema);
  const p = await par(ctx);
  if (!p.conversaId) return json({ ok: true });
  const equipe = user.role === "GOM";
  // Do outro lado: a joiner, ou qualquer conta que não seja ela
  const doOutro = `autor_id ${equipe ? "=" : "<>"}`;
  const agora = agoraIso();
  await db.batch([
    db
      .prepare(
        `UPDATE mensagens SET lida_em = ? WHERE conversa_id = ? AND ${doOutro} ?
            AND lida_em IS NULL AND data <= ?`,
      )
      .bind(agora, p.conversaId, p.joinerId, ate),
    // A leitura vale para a equipe inteira, então o aviso das outras também sai do contador
    db
      .prepare(
        `UPDATE notifications SET read_at = ?1 WHERE type = 'MENSAGEM' AND read_at IS NULL
            AND link_url = ?2 AND role = ?3
            AND (user_id = ?4 OR (?3 = 'GOM' AND comunidade_id = ?5))
            AND NOT EXISTS (SELECT 1 FROM mensagens
                 WHERE conversa_id = ?6 AND ${doOutro} ?7 AND lida_em IS NULL)`,
      )
      .bind(
        agora,
        `/mensagens?com=${encodeURIComponent(equipe ? p.joinerId : p.comunidadeId)}`,
        user.role,
        user.id,
        p.comunidadeId,
        p.conversaId,
        p.joinerId,
      ),
  ]);
  return json({ ok: true });
}

/** GET /api/mensagens/imagens/:id — só os dois lados da conversa. */
async function imagem({ db, env, user, params }: Ctx) {
  const r = await db
    .prepare(
      `SELECT i.r2_key, c.joiner_id, c.comunidade_id FROM mensagem_imagens i
         JOIN mensagens g ON g.id = i.mensagem_id JOIN conversas c ON c.id = g.conversa_id
        WHERE i.id = ?`,
    )
    .bind(params["id"])
    .first<{ r2_key: string; joiner_id: string; comunidade_id: string }>();
  const pode =
    r &&
    (user.role === "JOINER"
      ? r.joiner_id === user.id
      : r.comunidade_id === comunidadeDaSessao(user));
  if (!pode) throw naoEncontrado();
  return servirArquivo(env, r.r2_key, { nome: "imagem" });
}

export const rotasMensagens = [
  rota("GET", "/api/conversas", EQUIPE_E_JOINER, conversas),
  rota("GET", "/api/conversas/:lado/mensagens", EQUIPE_E_JOINER, mensagens),
  rota("POST", "/api/conversas/:lado/mensagens", EQUIPE_E_JOINER, enviar),
  rota("POST", "/api/conversas/:lado/lidas", EQUIPE_E_JOINER, marcarLidas),
  rota("GET", "/api/mensagens/imagens/:id", EQUIPE_E_JOINER, imagem),
];
