/**
 * Mensagens diretas: uma conversa por joiner ↔ conta da dona (a equipe escreve como ela, e
 * `enviado_por_id` guarda quem escreveu). `:pessoa` é sempre quem está do outro lado: a joiner,
 * para a equipe; a dona da comunidade, para a joiner.
 */

import { z } from "zod";
import {
  MAX_IMAGENS_MENSAGEM,
  MAX_IMAGEM_BYTES,
  MAX_TEXTO_MENSAGEM,
  type Conversa,
  type Mensagem,
} from "../src/app/lib/mensagens-types";
import { autoria, avatarSql, novoId, transacao } from "./comum";
import { comArquivos, lerArquivos, servirArquivo } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;
const ULTIMAS = 300;

const PARTICIPA = `EXISTS (SELECT 1 FROM comunidade_joiners p
  WHERE p.comunidade_id = m.id AND p.joiner_id = j.id)`;

/** GET /api/conversas — a joiner também vê as comunidades com que ainda não conversou. */
async function conversas({ db, user }: Ctx) {
  const joiner = user.role === "JOINER";
  const { results } = await db
    .prepare(
      `SELECT o.id, ${joiner ? "m.nome" : "o.nome"} AS nome, o.username, ${avatarSql("o")} AS avatar,
              ${PARTICIPA} AS ativa, u.texto, u.data, u.pedido_id, u.autor_id,
              (SELECT COUNT(*) FROM mensagem_imagens i WHERE i.mensagem_id = u.id) AS imagens,
              (SELECT COUNT(*) FROM mensagens n WHERE n.conversa_id = c.id AND n.lida_em IS NULL
                  AND n.autor_id = o.id) AS nao_lidas
         FROM comunidades m JOIN users j
         LEFT JOIN conversas c ON c.gom_id = m.gom_id AND c.joiner_id = j.id
         JOIN users o ON o.id = ${joiner ? "m.gom_id" : "j.id"}
         LEFT JOIN mensagens u ON u.id = (SELECT id FROM mensagens WHERE conversa_id = c.id
              ORDER BY data DESC, rowid DESC LIMIT 1)
        WHERE ${joiner ? `j.id = ? AND (c.id IS NOT NULL OR ${PARTICIPA})` : "m.id = ? AND c.id IS NOT NULL"}
        ORDER BY u.data DESC, nome`,
    )
    .bind(joiner ? user.id : comunidadeDaSessao(user))
    .all<{
      id: string;
      nome: string;
      username: string;
      avatar: string | null;
      ativa: number;
      texto: string | null;
      data: string | null;
      pedido_id: string | null;
      autor_id: string | null;
      imagens: number;
      nao_lidas: number;
    }>();
  return json(
    results.map((r): Conversa => ({
      id: r.id,
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar ?? undefined,
      ativa: !!r.ativa,
      naoLidas: r.nao_lidas,
      ultima: r.data
        ? {
            texto: (r.texto ?? "").slice(0, 200),
            data: r.data,
            minha: r.autor_id !== r.id,
            imagens: r.imagens,
            sobrePedido: !!r.pedido_id,
          }
        : undefined,
    })),
  );
}

interface Par {
  comunidadeId: string;
  gomId: string;
  joinerId: string;
  conversaId: string | null;
  ativa: boolean;
}

/** Os dois lados da conversa, ou 404 se a sessão não tem relação com `:pessoa`. */
async function par({ db, user, params }: Ctx): Promise<Par> {
  const equipe = user.role === "GOM";
  const joinerId = equipe ? params["pessoa"] : user.id;
  const r = await db
    .prepare(
      `SELECT m.id, m.gom_id, c.id AS conversa_id, ${PARTICIPA} AS ativa
         FROM comunidades m JOIN users j ON j.id = ?1
         LEFT JOIN conversas c ON c.gom_id = m.gom_id AND c.joiner_id = j.id
        WHERE ${equipe ? "m.id" : "m.gom_id"} = ?2`,
    )
    .bind(joinerId, equipe ? comunidadeDaSessao(user) : params["pessoa"])
    .first<{ id: string; gom_id: string; conversa_id: string | null; ativa: number }>();
  if (!r || (!r.ativa && !r.conversa_id)) throw naoEncontrado();
  return {
    comunidadeId: r.id,
    gomId: r.gom_id,
    joinerId,
    conversaId: r.conversa_id,
    ativa: !!r.ativa,
  };
}

/** GET /api/conversas/:pessoa/mensagens — as mais recentes, em ordem cronológica. */
async function mensagens(ctx: Ctx) {
  const { db, user } = ctx;
  const p = await par(ctx);
  if (!p.conversaId) return json([]);
  const meuLado = user.role === "GOM" ? p.gomId : p.joinerId;
  const { results } = await db
    .prepare(
      `SELECT m.id, m.autor_id, m.texto, m.data, m.pedido_id, m.lida_em, m.enviado_por_id,
              u.nome, u.username,
              (SELECT json_group_array(id) FROM (SELECT id FROM mensagem_imagens
                WHERE mensagem_id = m.id ORDER BY ordem)) AS imagens
         FROM mensagens m LEFT JOIN users u ON u.id = m.enviado_por_id
        WHERE m.conversa_id = ? ORDER BY m.data DESC, m.rowid DESC LIMIT ${ULTIMAS}`,
    )
    .bind(p.conversaId)
    .all<{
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
    }>();
  return json(
    results.reverse().map((m): Mensagem => {
      const imagens = (JSON.parse(m.imagens) as string[]).map((i) => `/api/mensagens/imagens/${i}`);
      return {
        id: m.id,
        minha: m.autor_id === meuLado,
        texto: m.texto,
        data: m.data,
        pedidoId: m.pedido_id ?? undefined,
        imagens: imagens.length ? imagens : undefined,
        lida: !!m.lida_em,
        // Só quando quem escreveu não é a própria conta da conversa (admin pela dona)
        enviadoPor:
          m.enviado_por_id !== m.autor_id
            ? autoria(m.enviado_por_id, m.nome, m.username, m.data)
            : undefined,
      };
    }),
  );
}

const EnvioSchema = z.object({
  texto: z.string().trim().max(MAX_TEXTO_MENSAGEM, "a mensagem é longa demais.").default(""),
  pedidoId: z.string().max(100).optional(),
});

/** POST /api/conversas/:pessoa/mensagens (multipart: texto, pedidoId, até 4 imagens). */
async function enviar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const p = await par(ctx);
  const fora = "vocês não estão mais na mesma comunidade.";
  if (!p.ativa) throw new ErroHttp(409, fora);
  const { arquivos, campos } = await lerArquivos(request, {
    max: MAX_IMAGENS_MENSAGEM,
    soImagens: true,
  });
  if (arquivos.some((a) => a.bytes.byteLength > MAX_IMAGEM_BYTES)) {
    throw new ErroHttp(413, "imagem muito grande. máximo 4 MB por imagem.");
  }
  const lido = EnvioSchema.safeParse(campos);
  if (!lido.success) throw new ErroHttp(400, lido.error.issues[0].message);
  const { texto, pedidoId } = lido.data;
  if (!texto && arquivos.length === 0) throw new ErroHttp(400, "escreva uma mensagem.");
  if (pedidoId) {
    const pedido = await db
      .prepare(`SELECT 1 FROM pedidos_mercari WHERE id = ? AND joiner_id = ? AND comunidade_id = ?`)
      .bind(pedidoId, p.joinerId, p.comunidadeId)
      .first();
    if (!pedido) throw naoEncontrado();
  }

  const equipe = user.role === "GOM";
  const id = novoId("msg");
  const imagens = arquivos.map((arquivo) => {
    const imagemId = novoId("img");
    return { id: imagemId, chave: `mensagens/${p.comunidadeId}/${imagemId}`, arquivo };
  });
  const n = arquivos.length;
  const resumo = texto
    ? texto.length > 90
      ? `${texto.slice(0, 90)}…`
      : texto
    : `📷 ${n} ${n > 1 ? "imagens" : "imagem"}`;
  const link = `/mensagens?com=${encodeURIComponent(equipe ? p.gomId : p.joinerId)}`;
  // Quem recebe: a joiner ou cada pessoa da equipe
  const destino = equipe
    ? { sql: `SELECT ? AS id`, bind: p.joinerId }
    : {
        sql: `SELECT user_id AS id FROM comunidade_membros
               WHERE comunidade_id = ? AND status = 'ATIVO' AND user_id IS NOT NULL`,
        bind: p.comunidadeId,
      };
  await comArquivos(env, imagens, () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM comunidade_joiners WHERE comunidade_id = ? AND joiner_id = ?)`,
        binds: [p.comunidadeId, p.joinerId],
      },
      fora,
      [
        db
          .prepare(`INSERT OR IGNORE INTO conversas (id, joiner_id, gom_id) VALUES (?, ?, ?)`)
          .bind(novoId("conv"), p.joinerId, p.gomId),
        db
          .prepare(
            `INSERT INTO mensagens (id, conversa_id, autor_id, texto, data, pedido_id, enviado_por_id)
             SELECT ?, id, ?, ?, ?, ?, ? FROM conversas WHERE joiner_id = ? AND gom_id = ?`,
          )
          .bind(
            id,
            equipe ? p.gomId : p.joinerId,
            texto,
            agoraIso(),
            pedidoId ?? null,
            user.id,
            p.joinerId,
            p.gomId,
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
                AND link_url = ? AND user_id IN (${destino.sql})`,
          )
          .bind(link, destino.bind),
        db
          .prepare(
            `INSERT INTO notifications (id, user_id, role, type, title, message, link_url)
             SELECT 'ntf_' || lower(hex(randomblob(16))), d.id, ?, 'MENSAGEM',
                    'nova mensagem de ' || (SELECT username FROM users WHERE id = ?) || ' 💬', ?, ?
               FROM (${destino.sql}) d`,
          )
          .bind(
            equipe ? "JOINER" : "GOM",
            equipe ? p.gomId : p.joinerId,
            resumo,
            link,
            destino.bind,
          ),
      ],
    ),
  );
  return json({ id }, 201);
}

const LidasSchema = z.object({ ate: z.string().datetime() });

/** POST /api/conversas/:pessoa/lidas — `ate` é a data da última mensagem que estava na tela. */
async function marcarLidas(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { ate } = await corpo(request, LidasSchema);
  const p = await par(ctx);
  if (!p.conversaId) return json({ ok: true });
  const outro = user.role === "GOM" ? p.joinerId : p.gomId;
  const agora = agoraIso();
  await db.batch([
    db
      .prepare(
        `UPDATE mensagens SET lida_em = ? WHERE conversa_id = ? AND autor_id = ?
            AND lida_em IS NULL AND data <= ?`,
      )
      .bind(agora, p.conversaId, outro, ate),
    // A leitura vale para a equipe inteira, então o aviso das outras também sai do contador
    db
      .prepare(
        `UPDATE notifications SET read_at = ?1 WHERE type = 'MENSAGEM' AND read_at IS NULL
            AND link_url = ?2 AND role = ?3
            AND (user_id = ?4 OR (?3 = 'GOM' AND user_id IN
                 (SELECT user_id FROM comunidade_membros WHERE comunidade_id = ?5)))
            AND NOT EXISTS (SELECT 1 FROM mensagens
                 WHERE conversa_id = ?6 AND autor_id = ?7 AND lida_em IS NULL)`,
      )
      .bind(
        agora,
        `/mensagens?com=${encodeURIComponent(outro)}`,
        user.role,
        user.id,
        p.comunidadeId,
        p.conversaId,
        outro,
      ),
  ]);
  return json({ ok: true });
}

/** GET /api/mensagens/imagens/:id — só os dois lados da conversa. */
async function imagem({ db, env, user, params }: Ctx) {
  const r = await db
    .prepare(
      `SELECT i.r2_key, c.joiner_id, m.id AS comunidade_id FROM mensagem_imagens i
         JOIN mensagens g ON g.id = i.mensagem_id JOIN conversas c ON c.id = g.conversa_id
         JOIN comunidades m ON m.gom_id = c.gom_id WHERE i.id = ?`,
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
  rota("GET", "/api/conversas/:pessoa/mensagens", EQUIPE_E_JOINER, mensagens),
  rota("POST", "/api/conversas/:pessoa/mensagens", EQUIPE_E_JOINER, enviar),
  rota("POST", "/api/conversas/:pessoa/lidas", EQUIPE_E_JOINER, marcarLidas),
  rota("GET", "/api/mensagens/imagens/:id", EQUIPE_E_JOINER, imagem),
];
