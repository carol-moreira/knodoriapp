/**
 * Sessões: cookie HttpOnly com um token aleatório; o banco guarda só o SHA-256 dele.
 * Duram 30 dias e são renovadas (janela deslizante) quando usadas depois de 1 dia.
 */

import { agoraIso, emHttps, ipDe, lerCookie, montarCookie, type WorkerEnv } from "../http";
import { sha256Hex, tokenAleatorio } from "./cripto";
import {
  COLUNAS_USER,
  equipeSql,
  montarSessaoUsuaria,
  type EquipeRow,
  type SessaoUsuaria,
  type UserRow,
} from "./usuario";

const DURACAO_MS = 30 * 24 * 60 * 60 * 1000;
const RENOVAR_APOS_MS = 24 * 60 * 60 * 1000;

const nomeCookie = (seguro: boolean) => (seguro ? "__Host-knodori_sessao" : "knodori_sessao");

/** Cria a sessão no banco e devolve o Set-Cookie. */
export async function criarSessao(
  request: Request,
  env: WorkerEnv,
  url: URL,
  userId: string,
): Promise<string> {
  const token = tokenAleatorio();
  const expira = new Date(Date.now() + DURACAO_MS).toISOString();
  await env.DB.prepare(
    `INSERT INTO sessoes (id, user_id, expira_em, ultimo_uso, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      await sha256Hex(token),
      userId,
      expira,
      agoraIso(),
      ipDe(request),
      (request.headers.get("user-agent") ?? "").slice(0, 300),
    )
    .run();
  // Limpeza oportunista das sessões vencidas
  await env.DB.prepare(`DELETE FROM sessoes WHERE expira_em < ?`).bind(agoraIso()).run();

  const seguro = emHttps(env, url);
  return montarCookie(nomeCookie(seguro), token, { maxAgeSeg: DURACAO_MS / 1000, seguro });
}

export const cookieApagado = (env: WorkerEnv, url: URL) => {
  const seguro = emHttps(env, url);
  return montarCookie(nomeCookie(seguro), "", { maxAgeSeg: 0, seguro });
};

export interface SessaoAtual extends SessaoUsuaria {
  sessaoId: string;
  row: UserRow;
  /** Set-Cookie a devolver quando a sessão foi renovada. */
  renovada?: string;
}

/** Lê a sessão do cookie. Null se não houver, se venceu ou se a conta foi suspensa. */
export async function lerSessao(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<SessaoAtual | null> {
  const seguro = emHttps(env, url);
  const token = lerCookie(request, nomeCookie(seguro));
  if (!token || token.length > 100) return null;

  const id = await sha256Hex(token);
  // Toda requisição passa por aqui: sessão, conta e equipe em uma ida só ao banco
  const conta = `(SELECT user_id FROM sessoes WHERE id = ?)`;
  const [sessoes, contas, equipes] = await env.DB.batch([
    env.DB.prepare(`SELECT user_id, expira_em, ultimo_uso FROM sessoes WHERE id = ?`).bind(id),
    env.DB.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE id = ${conta}`).bind(id),
    env.DB.prepare(equipeSql(conta)).bind(id),
  ]);
  const sessao = sessoes.results[0] as
    { user_id: string; expira_em: string; ultimo_uso: string | null } | undefined;
  if (!sessao) return null;

  const agora = Date.now();
  if (Date.parse(sessao.expira_em) <= agora) {
    await env.DB.prepare(`DELETE FROM sessoes WHERE id = ?`).bind(id).run();
    return null;
  }

  const row = contas.results[0] as UserRow | undefined;
  if (!row || row.status === "SUSPENSO") {
    await env.DB.prepare(`DELETE FROM sessoes WHERE user_id = ?`).bind(sessao.user_id).run();
    return null;
  }

  let renovada: string | undefined;
  if (!sessao.ultimo_uso || agora - Date.parse(sessao.ultimo_uso) > RENOVAR_APOS_MS) {
    await env.DB.prepare(`UPDATE sessoes SET expira_em = ?, ultimo_uso = ? WHERE id = ?`)
      .bind(new Date(agora + DURACAO_MS).toISOString(), agoraIso(), id)
      .run();
    renovada = montarCookie(nomeCookie(seguro), token, { maxAgeSeg: DURACAO_MS / 1000, seguro });
  }

  const equipe = (equipes.results[0] as EquipeRow | undefined) ?? null;
  return { ...(await montarSessaoUsuaria(env.DB, row, equipe)), sessaoId: id, row, renovada };
}

export async function encerrarSessao(env: WorkerEnv, sessaoId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM sessoes WHERE id = ?`).bind(sessaoId).run();
}

/** Derruba todas as sessões da conta (ex.: senha anulada ao vincular o Google). */
export async function encerrarTodas(env: WorkerEnv, userId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM sessoes WHERE user_id = ?`).bind(userId).run();
}
