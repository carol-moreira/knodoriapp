/**
 * Sessões: cookie HttpOnly com um token aleatório; o banco guarda só o SHA-256 dele.
 * Duram 30 dias e são renovadas (janela deslizante) quando usadas depois de 1 dia.
 *
 * Um aparelho pode ter até MAX_CONTAS contas conectadas: o cookie da sessão tem a conta em uso, e
 * um segundo cookie, também HttpOnly, guarda os tokens das outras. Cada conta tem a própria sessão;
 * trocar é só mudar qual token está em uso.
 */

import { MAX_CONTAS, type ContaConectada } from "../../src/app/lib/auth";
import { avatarSql } from "../comum";
import {
  ErroHttp,
  agoraIso,
  emHttps,
  ipDe,
  lerCookie,
  montarCookie,
  type WorkerEnv,
} from "../http";
import { sha256Hex, tokenAleatorio } from "./cripto";
import {
  COLUNAS_USER,
  comunidadeJoinerSql,
  equipeSql,
  type ComunidadeJoinerRow,
  montarSessaoUsuaria,
  type EquipeRow,
  type SessaoUsuaria,
  type UserRow,
} from "./usuario";

const DURACAO_MS = 30 * 24 * 60 * 60 * 1000;
const RENOVAR_APOS_MS = 24 * 60 * 60 * 1000;

const nomeCookie = (seguro: boolean) => (seguro ? "__Host-knodori_sessao" : "knodori_sessao");
const nomeContas = (seguro: boolean) => (seguro ? "__Host-knodori_contas" : "knodori_contas");

// ── Cookies ─────────────────────────────────────────────────────────────────

const umToken = (t: string | null): t is string => !!t && /^[\w-]{20,100}$/.test(t);

function tokensDoAparelho(request: Request, env: WorkerEnv, url: URL) {
  const seguro = emHttps(env, url);
  const ativo = lerCookie(request, nomeCookie(seguro));
  const outros = (lerCookie(request, nomeContas(seguro)) ?? "").split(".").filter(umToken);
  return {
    ativo: umToken(ativo) ? ativo : null,
    outros: [...new Set(outros)].filter((t) => t !== ativo).slice(0, MAX_CONTAS),
  };
}

/** Os dois Set-Cookie: o token em uso e os das outras contas. Vazio apaga o cookie. */
function cookiesDe(env: WorkerEnv, url: URL, ativo: string | null, outros: string[]): string[] {
  const seguro = emHttps(env, url);
  const um = (nome: string, valor: string) =>
    montarCookie(nome, valor, { maxAgeSeg: valor ? DURACAO_MS / 1000 : 0, seguro });
  return [um(nomeCookie(seguro), ativo ?? ""), um(nomeContas(seguro), outros.join("."))];
}

export const cookieApagado = (env: WorkerEnv, url: URL) => {
  const seguro = emHttps(env, url);
  return montarCookie(nomeCookie(seguro), "", { maxAgeSeg: 0, seguro });
};

// ── Contas conectadas ───────────────────────────────────────────────────────

interface Conectada {
  token: string;
  id: string;
  user_id: string;
  nome: string;
  username: string;
  avatar: string | null;
}

/** Sessões que ainda valem, na ordem dos tokens. */
async function conectadas(env: WorkerEnv, tokens: string[]): Promise<Conectada[]> {
  if (!tokens.length) return [];
  const ids = await Promise.all(tokens.map(sha256Hex));
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.user_id, u.nome, CASE WHEN u.onboarding_ok THEN u.username ELSE '' END AS username,
            ${avatarSql("u")} AS avatar
       FROM sessoes s JOIN users u ON u.id = s.user_id
      WHERE s.id IN (SELECT value FROM json_each(?)) AND s.expira_em > ? AND u.status = 'ATIVO'`,
  )
    .bind(JSON.stringify(ids), agoraIso())
    .all<Omit<Conectada, "token">>();
  return ids.flatMap((id, i) => {
    const r = results.find((x) => x.id === id);
    return r ? [{ ...r, token: tokens[i] }] : [];
  });
}

const todos = (t: { ativo: string | null; outros: string[] }) => [
  ...(t.ativo ? [t.ativo] : []),
  ...t.outros,
];

export const MSG_CONTAS = `já há ${MAX_CONTAS} contas neste aparelho. saia de uma para entrar em outra.`;

/** Outras contas que continuam conectadas quando `userId` entra. ErroHttp 409 se não couber. */
async function outrasContas(request: Request, env: WorkerEnv, url: URL, userId: string | null) {
  const lista = await conectadas(env, todos(tokensDoAparelho(request, env, url)));
  const outras = lista.filter((c) => c.user_id !== userId);
  if (outras.length >= MAX_CONTAS) throw new ErroHttp(409, MSG_CONTAS);
  return { outras, mesma: lista.filter((c) => c.user_id === userId) };
}

/** Antes de criar uma conta nova: ela caberia neste aparelho? */
export const exigirVaga = (request: Request, env: WorkerEnv, url: URL) =>
  outrasContas(request, env, url, null);

/** Sessão que passou a valer, com os cookies a devolver. */
export interface SessaoAberta {
  userId: string;
  sessaoId: string;
  cookies: string[];
}

/** Cria a sessão da conta que acabou de entrar. As que já estavam no aparelho continuam nele. */
export async function criarSessao(
  request: Request,
  env: WorkerEnv,
  url: URL,
  userId: string,
): Promise<SessaoAberta> {
  const { outras, mesma } = await outrasContas(request, env, url, userId);
  const token = tokenAleatorio();
  const sessaoId = await sha256Hex(token);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO sessoes (id, user_id, expira_em, ultimo_uso, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      sessaoId,
      userId,
      new Date(Date.now() + DURACAO_MS).toISOString(),
      agoraIso(),
      ipDe(request),
      (request.headers.get("user-agent") ?? "").slice(0, 300),
    ),
    // Entrou de novo na mesma conta: a sessão anterior deste aparelho não serve mais. E limpeza
    // oportunista das vencidas
    env.DB.prepare(
      `DELETE FROM sessoes WHERE expira_em < ? OR id IN (SELECT value FROM json_each(?))`,
    ).bind(agoraIso(), JSON.stringify(mesma.map((c) => c.id))),
  ]);
  return {
    userId,
    sessaoId,
    cookies: cookiesDe(
      env,
      url,
      token,
      outras.map((c) => c.token),
    ),
  };
}

/** Contas conectadas neste aparelho, com a que está em uso primeiro. */
export async function listarContas(
  request: Request,
  env: WorkerEnv,
  url: URL,
  sessaoId: string,
): Promise<ContaConectada[]> {
  const lista = await conectadas(env, todos(tokensDoAparelho(request, env, url)));
  return lista.map((c) => ({
    id: c.user_id,
    nome: c.nome,
    username: c.username,
    avatarUrl: c.avatar ?? undefined,
    atual: c.id === sessaoId,
  }));
}

/** Põe em uso o token de `c` e guarda os outros. */
async function usar(
  env: WorkerEnv,
  url: URL,
  c: Conectada,
  outras: Conectada[],
): Promise<SessaoAberta> {
  await env.DB.prepare(`UPDATE sessoes SET expira_em = ?, ultimo_uso = ? WHERE id = ?`)
    .bind(new Date(Date.now() + DURACAO_MS).toISOString(), agoraIso(), c.id)
    .run();
  return {
    userId: c.user_id,
    sessaoId: c.id,
    cookies: cookiesDe(
      env,
      url,
      c.token,
      outras.map((o) => o.token),
    ),
  };
}

/** Troca para outra conta conectada: só vale com o token dela no cookie deste aparelho. */
export async function trocarConta(
  request: Request,
  env: WorkerEnv,
  url: URL,
  contaId: string,
): Promise<SessaoAberta> {
  const lista = await conectadas(env, todos(tokensDoAparelho(request, env, url)));
  const alvo = lista.find((c) => c.user_id === contaId);
  if (!alvo) {
    throw new ErroHttp(404, "essa conta não está mais conectada neste aparelho. entre de novo.");
  }
  return usar(
    env,
    url,
    alvo,
    lista.filter((c) => c !== alvo),
  );
}

/** A sessão em uso acabou (saída, vencimento, suspensão): vale a próxima conta conectada. */
export async function proximaConta(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<SessaoAberta | null> {
  const [proxima, ...outras] = await conectadas(env, tokensDoAparelho(request, env, url).outros);
  return proxima ? usar(env, url, proxima, outras) : null;
}

/** "Sair de todas": encerra as sessões deste aparelho. As de outros aparelhos continuam. */
export async function sairDeTodas(request: Request, env: WorkerEnv, url: URL): Promise<string[]> {
  const ids = await Promise.all(todos(tokensDoAparelho(request, env, url)).map(sha256Hex));
  await env.DB.prepare(`DELETE FROM sessoes WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(ids))
    .run();
  return cookiesDe(env, url, null, []);
}

// ── Sessão da requisição ────────────────────────────────────────────────────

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
  const conta = `(SELECT user_id FROM sessoes WHERE id = ?1)`;
  const [sessoes, contas, equipes, daJoiner] = await env.DB.batch([
    env.DB.prepare(`SELECT user_id, expira_em, ultimo_uso FROM sessoes WHERE id = ?`).bind(id),
    env.DB.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE id = ${conta}`).bind(id),
    env.DB.prepare(equipeSql(conta)).bind(id),
    env.DB.prepare(comunidadeJoinerSql(conta)).bind(id),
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

  const lida = {
    equipe: (equipes.results[0] as EquipeRow | undefined) ?? null,
    joiner: (daJoiner.results[0] as ComunidadeJoinerRow | undefined) ?? null,
  };
  return { ...(await montarSessaoUsuaria(env.DB, row, id, lida)), sessaoId: id, row, renovada };
}

export async function encerrarSessao(env: WorkerEnv, sessaoId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM sessoes WHERE id = ?`).bind(sessaoId).run();
}

/** Derruba todas as sessões da conta (ex.: senha anulada ao vincular o Google). */
export async function encerrarTodas(env: WorkerEnv, userId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM sessoes WHERE user_id = ?`).bind(userId).run();
}
