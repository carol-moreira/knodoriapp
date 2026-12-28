/**
 * Rotas de autenticação:
 *
 *   POST  /api/auth/register         { email, password }          → cria JOINER + sessão
 *   POST  /api/auth/login            { email, password }          → sessão
 *   POST  /api/auth/logout                                        → encerra a sessão
 *   GET   /api/auth/me                                            → { user, needsOnboarding } | 401
 *   PATCH /api/auth/onboarding       { nome, username, avatarUrl? }
 *   PATCH /api/auth/perfil           { nome?, username?, avatarUrl?, telefone?, faves?, wishlistUrl? }
 *   GET   /api/auth/google  ·  GET /api/auth/google/callback
 */

import { z } from "zod";
import { agoraIso, erro, ipDe, json, lerCorpo, type WorkerEnv } from "../http";
import { conferirSenha, gastarTempoDeSenha, gerarHashSenha } from "./cripto";
import { callbackGoogle, iniciarGoogle, usernameProvisorio } from "./google";
import { LIMITES, bloqueado, contar, zerar } from "./limite";
import { cookieApagado, criarSessao, encerrarSessao, lerSessao, type SessaoAtual } from "./sessao";
import {
  buscarPorEmail,
  buscarPorId,
  montarSessaoUsuaria,
  registrarAcesso,
  vincularConvites,
} from "./usuario";

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

const email = z
  .string({ required_error: "informe o e-mail." })
  .trim()
  .toLowerCase()
  .max(254, "e-mail inválido.")
  .email("e-mail inválido.");

const senhaNova = z
  .string({ required_error: "informe a senha." })
  .min(8, "a senha precisa ter no mínimo 8 caracteres.")
  .max(200, "senha longa demais.")
  .refine((s) => /[A-Za-z]/.test(s) && /[0-9]/.test(s), "a senha precisa ter letras e números.");

const nome = z.string().trim().min(1, "informe seu nome.").max(80, "nome longo demais.");

const username = z
  .string()
  .trim()
  .regex(/^@[A-Za-z0-9_.]{3,30}$/, "o @ deve ter de 3 a 30 letras, números, _ ou .");

/** 1 MB de data URL ≈ 700 KB de imagem (o D1 aceita até 2 MB por valor). 🔌 trocar por R2. */
const MAX_AVATAR = 1_000_000;
const avatarUrl = z
  .string()
  .max(MAX_AVATAR, "a foto é grande demais. use uma imagem de até 700 KB.")
  .refine(
    (v) =>
      /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ||
      /^https:\/\/[^\s"'<>]+$/.test(v) ||
      /^[a-z0-9_-]{1,40}$/.test(v), // id de avatar pronto (onboarding)
    "foto de perfil inválida.",
  );

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `máximo de ${max} caracteres.`)
    .transform((v) => v || null)
    .nullable();

const CredenciaisSchema = z.object({ email, password: z.string().min(1).max(200) });
const RegistroSchema = z.object({ email, password: senhaNova });
const OnboardingSchema = z.object({ nome, username, avatarUrl: avatarUrl.nullish() });
const PerfilSchema = z
  .object({
    nome,
    username,
    avatarUrl: avatarUrl.nullable(),
    telefone: textoOpcional(30),
    faves: textoOpcional(1000),
    wishlistUrl: textoOpcional(500),
  })
  .partial();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MSG_CREDENCIAIS = "e-mail ou senha incorretos.";
const MSG_SUSPENSA = "sua conta está suspensa. fale com o suporte da KNODORI.";
const MSG_LIMITE = "muitas tentativas. aguarde alguns minutos e tente de novo.";

const violouUnico = (e: unknown, coluna: string) =>
  e instanceof Error && e.message.includes("UNIQUE") && e.message.includes(coluna);

async function respostaDaConta(env: WorkerEnv, userId: string, cookies: string[] = []) {
  const row = await buscarPorId(env.DB, userId);
  if (!row) return erro(401, "sessão inválida.");
  const headers = new Headers();
  for (const c of cookies) headers.append("set-cookie", c);
  return json(await montarSessaoUsuaria(env.DB, row), 200, headers);
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function registrar(request: Request, env: WorkerEnv, url: URL) {
  const chaveIp = `registro:${ipDe(request)}`;
  if (await bloqueado(env.DB, chaveIp, LIMITES.registroIp)) return erro(429, MSG_LIMITE);

  const corpo = await lerCorpo(request, RegistroSchema);
  if (!corpo.ok) return corpo.resposta;
  const { email, password } = corpo.data;

  const msgExiste = "este e-mail já tem conta. entre com sua senha ou com o google.";
  if (await buscarPorEmail(env.DB, email)) return erro(409, msgExiste);

  await contar(env.DB, chaveIp, LIMITES.registroIp);
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare(
      `INSERT INTO users (id, email, username, nome, role, password_hash, auth_provider)
       VALUES (?, ?, ?, '', 'JOINER', ?, 'email')`,
    )
      .bind(id, email, usernameProvisorio(), await gerarHashSenha(password))
      .run();
  } catch (e) {
    if (violouUnico(e, "users.email")) return erro(409, msgExiste);
    throw e;
  }

  await registrarAcesso(env.DB, id);
  return respostaDaConta(env, id, [await criarSessao(request, env, url, id)]);
}

async function entrar(request: Request, env: WorkerEnv, url: URL) {
  const corpo = await lerCorpo(request, CredenciaisSchema);
  if (!corpo.ok) return corpo.resposta;
  const { email, password } = corpo.data;

  const chaveEmail = `email:${email}`;
  const chaveIp = `ip:${ipDe(request)}`;
  if (
    (await bloqueado(env.DB, chaveEmail, LIMITES.loginEmail)) ||
    (await bloqueado(env.DB, chaveIp, LIMITES.loginIp))
  ) {
    return erro(429, MSG_LIMITE);
  }

  const row = await buscarPorEmail(env.DB, email);
  const ok = row?.password_hash
    ? await conferirSenha(password, row.password_hash)
    : (await gastarTempoDeSenha(password), false);

  if (!row || !ok) {
    await contar(env.DB, chaveEmail, LIMITES.loginEmail);
    await contar(env.DB, chaveIp, LIMITES.loginIp);
    return erro(401, MSG_CREDENCIAIS);
  }
  // Só depois da senha certa (não revela o status de contas alheias)
  if (row.status === "SUSPENSO") return erro(403, MSG_SUSPENSA);

  await zerar(env.DB, chaveEmail);
  await vincularConvites(env.DB, row);
  await registrarAcesso(env.DB, row.id);
  return respostaDaConta(env, row.id, [await criarSessao(request, env, url, row.id)]);
}

async function onboarding(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const corpo = await lerCorpo(request, OnboardingSchema);
  if (!corpo.ok) return corpo.resposta;
  const { nome, username, avatarUrl } = corpo.data;
  try {
    await env.DB.prepare(
      `UPDATE users SET nome = ?, username = ?, avatar_url = COALESCE(?, avatar_url),
              onboarding_ok = 1, atualizado_em = ?
        WHERE id = ?`,
    )
      .bind(nome, username, avatarUrl ?? null, agoraIso(), sessao.user.id)
      .run();
  } catch (e) {
    if (violouUnico(e, "users.username")) return erro(409, "esse @ já está em uso. escolha outro.");
    throw e;
  }
  return respostaDaConta(env, sessao.user.id);
}

const COLUNA_PERFIL = {
  nome: "nome",
  username: "username",
  avatarUrl: "avatar_url",
  telefone: "telefone",
  faves: "faves",
  wishlistUrl: "wishlist_url",
} as const;

async function salvarPerfil(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const corpo = await lerCorpo(request, PerfilSchema);
  if (!corpo.ok) return corpo.resposta;

  const campos = (Object.keys(COLUNA_PERFIL) as (keyof typeof COLUNA_PERFIL)[]).filter(
    (k) => corpo.data[k] !== undefined,
  );
  if (campos.length) {
    try {
      await env.DB.prepare(
        `UPDATE users SET ${campos.map((k) => `${COLUNA_PERFIL[k]} = ?`).join(", ")},
                atualizado_em = ? WHERE id = ?`,
      )
        .bind(...campos.map((k) => corpo.data[k] ?? null), agoraIso(), sessao.user.id)
        .run();
    } catch (e) {
      if (violouUnico(e, "users.username")) {
        return erro(409, "esse @ já está em uso. escolha outro.");
      }
      throw e;
    }
  }
  return respostaDaConta(env, sessao.user.id);
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------

/** Atende /api/auth/*; devolve null para outras rotas. */
export async function rotasAuth(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response | null> {
  const rota = `${request.method} ${url.pathname.replace(/\/+$/, "")}`;

  switch (rota) {
    case "GET /api/auth/google":
      return iniciarGoogle(env, url);
    case "GET /api/auth/google/callback":
      return callbackGoogle(request, env, url);
    case "POST /api/auth/register":
      return registrar(request, env, url);
    case "POST /api/auth/login":
      return entrar(request, env, url);
  }

  if (!url.pathname.startsWith("/api/auth/")) return null;

  const sessao = await lerSessao(request, env, url);

  if (rota === "POST /api/auth/logout") {
    if (sessao) await encerrarSessao(env, sessao.sessaoId);
    return json({ ok: true }, 200, { "set-cookie": cookieApagado(env, url) });
  }

  if (!sessao)
    return json({ message: "sem sessão." }, 401, { "set-cookie": cookieApagado(env, url) });

  switch (rota) {
    case "GET /api/auth/me": {
      const headers = new Headers();
      if (sessao.renovada) headers.append("set-cookie", sessao.renovada);
      return json({ user: sessao.user, needsOnboarding: sessao.needsOnboarding }, 200, headers);
    }
    case "PATCH /api/auth/onboarding":
      return onboarding(request, env, sessao);
    case "PATCH /api/auth/perfil":
      return salvarPerfil(request, env, sessao);
  }

  return erro(404, "não encontrado.");
}
