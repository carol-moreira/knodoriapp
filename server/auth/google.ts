/**
 * Login com Google — OAuth 2.0 / OpenID Connect, fluxo "authorization code" no servidor.
 *
 *   GET /api/auth/google           → redireciona para o Google (state + PKCE S256 + nonce)
 *   GET /api/auth/google/callback  → troca o code pelo ID token, cria/vincula a conta e a sessão
 *
 * O client secret só existe no Worker. O ID token vem direto do Google pelo canal servidor →
 * servidor (TLS) autenticado com o client secret, então, como permite o OpenID Connect Core
 * §3.1.3.7, validamos as claims (iss, aud, exp, nonce) sem baixar as chaves de assinatura.
 */

import {
  ErroHttp,
  agoraIso,
  emHttps,
  lerCookie,
  montarCookie,
  origemPublica,
  type WorkerEnv,
} from "../http";
import { deB64Url, sha256B64Url, tokenAleatorio } from "./cripto";
import { LIMITES, ipDoLimite, tentar } from "./limite";
import { criarSessao, encerrarTodas } from "./sessao";
import { COLUNAS_USER, buscarPorEmail, registrarAcesso, type UserRow } from "./usuario";

const AUTORIZAR = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const EMISSORES = new Set(["https://accounts.google.com", "accounts.google.com"]);
const VALIDADE_ESTADO_MS = 10 * 60 * 1000;

const nomeCookieOauth = (seguro: boolean) => (seguro ? "__Host-knodori_oauth" : "knodori_oauth");
const callbackUrl = (env: WorkerEnv, url: URL) =>
  `${origemPublica(env, url)}/api/auth/google/callback`;

function redirecionar(destino: string, cookies: string[] = []): Response {
  const headers = new Headers({ location: destino, "cache-control": "no-store" });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(null, { status: 302, headers });
}

/** Volta para a tela de login com um código de erro (mensagem no GoogleButtonComponent). */
const falhar = (env: WorkerEnv, url: URL, codigo: string, cookies: string[] = []) =>
  redirecionar(`${origemPublica(env, url)}/login?erro=${codigo}`, cookies);

export async function iniciarGoogle(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return falhar(env, url, "google_indisponivel");
  }
  if (!(await tentar(env.DB, `google:${ipDoLimite(request)}`, LIMITES.googleIp))) {
    return falhar(env, url, "google_limite");
  }

  const estado = tokenAleatorio();
  const verifier = tokenAleatorio(48);
  const nonce = tokenAleatorio();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM oauth_estados WHERE expira_em < ?`).bind(agoraIso()),
    env.DB.prepare(
      `INSERT INTO oauth_estados (estado, code_verifier, nonce, expira_em) VALUES (?, ?, ?, ?)`,
    ).bind(estado, verifier, nonce, new Date(Date.now() + VALIDADE_ESTADO_MS).toISOString()),
  ]);

  const destino = new URL(AUTORIZAR);
  destino.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl(env, url),
    response_type: "code",
    scope: "openid email profile",
    state: estado,
    nonce,
    code_challenge: await sha256B64Url(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

  const seguro = emHttps(env, url);
  return redirecionar(destino.toString(), [
    montarCookie(nomeCookieOauth(seguro), estado, {
      maxAgeSeg: VALIDADE_ESTADO_MS / 1000,
      seguro,
    }),
  ]);
}

interface ClaimsGoogle {
  iss: string;
  aud: string;
  exp: number;
  nonce?: string;
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
}

function lerIdToken(idToken: string): ClaimsGoogle | null {
  const partes = idToken.split(".");
  if (partes.length !== 3) return null;
  try {
    return JSON.parse(new TextDecoder().decode(deB64Url(partes[1]))) as ClaimsGoogle;
  } catch {
    return null;
  }
}

export async function callbackGoogle(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response> {
  const seguro = emHttps(env, url);
  const limparOauth = montarCookie(nomeCookieOauth(seguro), "", { maxAgeSeg: 0, seguro });

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return falhar(env, url, "google_indisponivel", [limparOauth]);
  }
  if (url.searchParams.get("error")) return falhar(env, url, "google_cancelado", [limparOauth]);

  const code = url.searchParams.get("code");
  const estado = url.searchParams.get("state");
  // O state precisa bater com o cookie deste navegador (impede login forçado por CSRF)
  if (!code || !estado || lerCookie(request, nomeCookieOauth(seguro)) !== estado) {
    return falhar(env, url, "google_expirado", [limparOauth]);
  }

  // Uso único: lê e apaga
  const pendente = await env.DB.prepare(
    `DELETE FROM oauth_estados WHERE estado = ? RETURNING code_verifier, nonce, expira_em`,
  )
    .bind(estado)
    .first<{ code_verifier: string; nonce: string; expira_em: string }>();
  if (!pendente || Date.parse(pendente.expira_em) <= Date.now()) {
    return falhar(env, url, "google_expirado", [limparOauth]);
  }

  const respostaToken = await fetch(TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(env, url),
      grant_type: "authorization_code",
      code_verifier: pendente.code_verifier,
    }),
  });
  if (!respostaToken.ok) {
    console.error("google token", respostaToken.status, await respostaToken.text());
    return falhar(env, url, "google_falhou", [limparOauth]);
  }
  const { id_token } = await respostaToken.json<{ id_token?: string }>();
  const claims = id_token ? lerIdToken(id_token) : null;

  if (
    !claims ||
    !EMISSORES.has(claims.iss) ||
    claims.aud !== env.GOOGLE_CLIENT_ID ||
    claims.exp * 1000 <= Date.now() ||
    claims.nonce !== pendente.nonce ||
    !claims.sub
  ) {
    return falhar(env, url, "google_falhou", [limparOauth]);
  }
  if (!claims.email || claims.email_verified !== true) {
    return falhar(env, url, "google_email", [limparOauth]);
  }

  const row = await contaDoGoogle(env, claims);
  if (row.status === "SUSPENSO") return falhar(env, url, "conta_suspensa", [limparOauth]);

  await registrarAcesso(env.DB, row.id);
  let cookies: string[];
  try {
    ({ cookies } = await criarSessao(request, env, url, row.id));
  } catch (e) {
    if (e instanceof ErroHttp) return falhar(env, url, "limite_contas", [limparOauth]);
    throw e;
  }
  // "/" decide entre onboarding e o painel do role (RootRedirectPage)
  return redirecionar(`${origemPublica(env, url)}/`, [limparOauth, ...cookies]);
}

/** Encontra a conta do Google (pelo sub ou pelo e-mail) ou cria uma nova. */
async function contaDoGoogle(env: WorkerEnv, claims: ClaimsGoogle): Promise<UserRow> {
  const db = env.DB;
  const email = claims.email!.trim().toLowerCase();

  const porSub = await db
    .prepare(`SELECT ${COLUNAS_USER} FROM users WHERE google_sub = ?`)
    .bind(claims.sub)
    .first<UserRow>();
  if (porSub) return porSub;

  const porEmail = await buscarPorEmail(db, email);
  if (porEmail) {
    // Conta criada com senha e e-mail nunca comprovado: quem criou pode não ser a dona do
    // e-mail. Como o Google comprova que ela é, a senha antiga é anulada e as sessões abertas
    // caem (evita que alguém "reserve" o e-mail de outra pessoa e entre depois na conta dela).
    const anularSenha = !porEmail.email_verificado && !!porEmail.password_hash;
    await db
      .prepare(
        `UPDATE users SET google_sub = ?, email_verificado = 1,
                password_hash = CASE WHEN ? THEN NULL ELSE password_hash END,
                avatar_url = COALESCE(avatar_url, ?),
                atualizado_em = ?
          WHERE id = ?`,
      )
      .bind(claims.sub, anularSenha ? 1 : 0, claims.picture ?? null, agoraIso(), porEmail.id)
      .run();
    if (anularSenha) await encerrarTodas(env, porEmail.id);
    return {
      ...porEmail,
      google_sub: claims.sub,
      email_verificado: 1,
      password_hash: anularSenha ? null : porEmail.password_hash,
      avatar_url: porEmail.avatar_url ?? claims.picture ?? null,
    };
  }

  const id = crypto.randomUUID();
  const nome = (claims.name ?? email.split("@")[0]).slice(0, 80);
  await db
    .prepare(
      `INSERT INTO users (id, email, username, nome, role, avatar_url, auth_provider,
                          google_sub, email_verificado, onboarding_ok)
       VALUES (?, ?, ?, ?, 'JOINER', ?, 'google', ?, 1, 0)`,
    )
    .bind(id, email, usernameProvisorio(), nome, claims.picture ?? null, claims.sub)
    .run();
  const nova = await db
    .prepare(`SELECT ${COLUNAS_USER} FROM users WHERE id = ?`)
    .bind(id)
    .first<UserRow>();
  return nova!;
}

/** username é NOT NULL UNIQUE: até o onboarding a conta usa um provisório (não exibido). */
export const usernameProvisorio = () => `@novo_${tokenAleatorio(9)}`;
