/**
 * Central de notificações da conta logada. Quem cria as notificações são as próprias ações (ver
 * `notificar*` em comum.ts) e os lembretes (alertas.ts); não há rota para enviar.
 *
 * Uma linha pode ser de uma pessoa (`user_id`) ou do role inteiro (`user_id` nulo). Nesse caso a
 * leitura e a limpeza de cada uma ficam em `notification_reads`.
 */

import { z } from "zod";
import type { UserRole } from "../src/app/lib/auth";
import { origemDoAviso, type Notificacao } from "../src/app/lib/notificacoes-types";
import { comunidadesDaJoiner } from "./auth/usuario";
import { urlDaLogo } from "./comum";
import { agoraIso, corpo, json, naoEncontrado } from "./http";
import { TODAS, rota, type Ctx } from "./rotas";

const MAX_LISTA = 300;

/**
 * Linhas que a conta enxerga: ?1 = conta, ?2 = role atual. As de tipo MENSAGEM existem só para o
 * push (push.ts): o chat tem o próprio contador. As da própria conta aparecem todas, como joiner e
 * como equipe: abrir uma troca para a comunidade dela. As da equipe somem para quem saiu dela.
 */
const MINHAS = `FROM notifications n
  JOIN users u ON u.id = ?1
  LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = ?1
  WHERE (n.role = 'ADMIN') = (?2 = 'ADMIN') AND n.type <> 'MENSAGEM'
    AND (n.role = 'JOINER' OR n.comunidade_id IS NULL OR EXISTS (SELECT 1 FROM comunidade_membros m
          WHERE m.comunidade_id = n.comunidade_id AND m.user_id = ?1 AND m.status = 'ATIVO'
            AND u.role = 'GOM'))
    AND (n.user_id = ?1 OR
    (n.user_id IS NULL AND n.role = ?2 AND r.cleared_at IS NULL AND n.created_at >= u.criado_em))`;

async function listar({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT n.id, n.type, n.title, n.message, n.link_url, n.created_at, n.role,
              COALESCE(n.read_at, r.read_at) AS read_at, n.comunidade_id,
              (SELECT nome FROM comunidades c WHERE c.id = n.comunidade_id
                  AND (n.role <> 'JOINER' OR c.id IN (${comunidadesDaJoiner("?1")}))) AS comunidade,
              (SELECT nome FROM comunidades c WHERE c.id = n.comunidade_id) AS origem,
              (SELECT logo_key FROM comunidades c WHERE c.id = n.comunidade_id) AS logo_key
         ${MINHAS} ORDER BY n.created_at DESC, n.rowid DESC LIMIT ${MAX_LISTA}`,
    )
    .bind(user.id, user.role)
    .all<{
      id: string;
      type: Notificacao["type"];
      title: string;
      message: string;
      link_url: string | null;
      created_at: string;
      read_at: string | null;
      role: UserRole;
      comunidade_id: string | null;
      /** Nulo se a pessoa não pode mais abrir a comunidade. */
      comunidade: string | null;
      origem: string | null;
      logo_key: string | null;
    }>();
  return json(
    results.map((r): Notificacao => ({
      id: r.id,
      type: r.type,
      title: r.title,
      message: r.message,
      linkUrl: r.link_url ?? undefined,
      origem: origemDoAviso({ type: r.type, link: r.link_url, comunidade: r.origem }),
      comunidade:
        // De outra comunidade, ou desta no outro jeito de abrir (equipe ou compras)
        r.comunidade_id &&
        r.comunidade &&
        (r.comunidade_id !== user.comunidadeId || r.role !== user.role)
          ? {
              id: r.comunidade_id,
              nome: r.comunidade,
              como: r.role === "JOINER" ? "JOINER" : "EQUIPE",
            }
          : undefined,
      logoUrl: urlDaLogo(r.logo_key),
      readAt: r.read_at,
      createdAt: r.created_at,
    })),
  );
}

const IdsSchema = z.object({ ids: z.array(z.string().max(100)).min(1).max(MAX_LISTA) });

/** Ids do corpo que são mesmo da conta; nenhum → 404. */
async function meusIds({ db, user, request }: Ctx): Promise<string> {
  const { ids } = await corpo(request, IdsSchema);
  const { results } = await db
    .prepare(`SELECT n.id ${MINHAS} AND n.id IN (SELECT value FROM json_each(?3))`)
    .bind(user.id, user.role, JSON.stringify(ids))
    .all<{ id: string }>();
  if (results.length === 0) throw naoEncontrado();
  return JSON.stringify(results.map((r) => r.id));
}

async function marcarLidas(ctx: Ctx) {
  const { db, user } = ctx;
  const ids = await meusIds(ctx);
  const agora = agoraIso();
  await db.batch([
    db
      .prepare(
        `UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL
            AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(agora, user.id, ids),
    db
      .prepare(
        `INSERT OR IGNORE INTO notification_reads (notification_id, user_id, read_at)
         SELECT id, ?, ? FROM notifications
          WHERE user_id IS NULL AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(user.id, agora, ids),
  ]);
  return json({ ok: true });
}

/** Tira da central só o que já foi lido. */
async function limpar(ctx: Ctx) {
  const { db, user } = ctx;
  const ids = await meusIds(ctx);
  await db.batch([
    db
      .prepare(
        `DELETE FROM notifications WHERE user_id = ? AND read_at IS NOT NULL
            AND id IN (SELECT value FROM json_each(?))`,
      )
      .bind(user.id, ids),
    db
      .prepare(
        `UPDATE notification_reads SET cleared_at = ? WHERE user_id = ?
            AND notification_id IN (SELECT value FROM json_each(?))`,
      )
      .bind(agoraIso(), user.id, ids),
  ]);
  return json({ ok: true });
}

export const rotasNotificacoes = [
  rota("GET", "/api/notificacoes", TODAS, listar),
  rota("POST", "/api/notificacoes/lidas", TODAS, marcarLidas),
  rota("POST", "/api/notificacoes/limpar", TODAS, limpar),
];
