/**
 * Rotas de autenticação:
 *
 *   POST  /api/auth/register         { email, password }          → cria JOINER + sessão
 *   POST  /api/auth/login            { email, password }          → sessão
 *   POST  /api/auth/logout                                        → encerra a sessão
 *   GET   /api/auth/me                                            → { user, needsOnboarding } | 401
 *   PATCH /api/auth/onboarding       { nome, username, avatarUrl?, comunidade?, aceiteTermos, maiorDeIdade }
 *   PATCH /api/auth/perfil           { nome?, username?, avatarUrl?, telefone?, faves?, wishlistUrl?, capaUrl? }
 *   POST  /api/auth/senha            { novaSenha, senhaAtual? }   → cria ou troca a senha
 *   POST  /api/auth/senha/esqueci   ·  POST /api/auth/senha/redefinir  (recuperacao.ts)
 *   POST  /api/auth/aceite  ·  GET /api/auth/dados  ·  GET /api/auth/exclusao  ·  POST /api/auth/excluir
 *                                                                (../privacidade.ts)
 *   PUT   /api/auth/tutorial         { role, vistos, passo? }     (../tutorial.ts)
 *   GET   /api/auth/google  ·  GET /api/auth/google/callback
 */

import { z } from "zod";
import { telefoneWhatsApp } from "../../src/app/lib/financeiro-types";
import { linkHttp } from "../../src/app/lib/perfil";
import { agoraIso, erro, ipDe, json, lerCorpo, type WorkerEnv } from "../http";
import { conferirSenha, gastarTempoDeSenha, gerarHashSenha } from "./cripto";
import { callbackGoogle, iniciarGoogle, usernameProvisorio } from "./google";
import { CadastroComunidadeSchema, pedirComunidade } from "../cadastro-comunidade";
import {
  aceitar,
  excluirConta,
  exportarDados,
  gravarAceite,
  maiorDeIdade,
  situacaoExclusao,
  versaoAtual,
} from "../privacidade";
import { salvarTutorial } from "../tutorial";
import { esqueciSenha, redefinirSenha } from "./recuperacao";
import { LIMITES, bloqueado, contar, tentar, zerar } from "./limite";
import { cookieApagado, criarSessao, encerrarSessao, lerSessao, type SessaoAtual } from "./sessao";
import {
  buscarPorEmail,
  buscarPorId,
  limiteTrocaUsername,
  montarSessaoUsuaria,
  registrarAcesso,
  usernameLiberadoEm,
  vincularConvites,
} from "./usuario";

// ---------------------------------------------------------------------------
// Validação
// ---------------------------------------------------------------------------

const email = z
  .string({ error: "informe o e-mail." })
  .trim()
  .toLowerCase()
  .max(254, "e-mail inválido.")
  .email("e-mail inválido.");

const senhaNova = z
  .string({ error: "informe a senha." })
  .min(8, "a senha precisa ter no mínimo 8 caracteres.")
  .max(200, "senha longa demais.")
  .refine((s) => /[A-Za-z]/.test(s) && /[0-9]/.test(s), "a senha precisa ter letras e números.");

const nome = z.string().trim().min(1, "informe seu nome.").max(80, "nome longo demais.");

const username = z
  .string()
  .trim()
  .regex(/^@[A-Za-z0-9_.]{3,30}$/, "o @ deve ter de 3 a 30 letras, números, _ ou .");

/** 1 MB de data URL ≈ 700 KB de imagem (o D1 aceita até 2 MB por valor). PENDENTE: trocar por R2. */
const MAX_AVATAR = 1_000_000;
const avatarUrl = z
  .string()
  .max(MAX_AVATAR, "a imagem é grande demais. use uma de até 700 KB.")
  .refine(
    (v) =>
      /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v) ||
      /^https:\/\/[^\s"'<>]+$/.test(v) ||
      /^[a-z0-9_-]{1,40}$/.test(v), // id de avatar pronto (onboarding)
    "imagem inválida.",
  );

/** A capa aceita as mesmas imagens do avatar, menos os avatares prontos. */
const capaUrl = avatarUrl.refine((v) => !/^[a-z0-9_-]{1,40}$/.test(v), "imagem de capa inválida.");

const linkOpcional = z
  .string()
  .trim()
  .max(500, "máximo de 500 caracteres.")
  .refine((v) => !v || linkHttp(v), "a wishlist precisa ser um link que começa com https://")
  .transform((v) => v || null)
  .nullable();

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `máximo de ${max} caracteres.`)
    .transform((v) => v || null)
    .nullable();

const CredenciaisSchema = z.object({ email, password: z.string().min(1).max(200) });
const RegistroSchema = z.object({ email, password: senhaNova });
const SenhaSchema = z.object({
  novaSenha: senhaNova,
  senhaAtual: z.string().min(1).max(200).optional(),
});
const EsqueciSchema = z.object({ email });
const RedefinirSchema = z.object({ token: z.string().min(20).max(100), novaSenha: senhaNova });
const OnboardingSchema = z.object({
  nome,
  username,
  avatarUrl: avatarUrl.nullish(),
  /** Quem é GOM já pede o cadastro da comunidade junto com o perfil. */
  comunidade: CadastroComunidadeSchema.optional(),
  aceiteTermos: versaoAtual("TERMOS"),
  maiorDeIdade,
});
const PerfilSchema = z
  .object({
    nome,
    username,
    avatarUrl: avatarUrl.nullable(),
    telefone: textoOpcional(30),
    /** Aceita receber avisos de pagamento no WhatsApp. */
    whatsappPagamentos: z.boolean(),
    faves: textoOpcional(1000),
    wishlistUrl: linkOpcional,
    capaUrl: capaUrl.nullable(),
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

const MSG_USERNAME = "esse @ já está em uso. escolha outro.";

/** O @ (parâmetro ?1) não é o antigo de outra conta (parâmetro ?2 = a própria). */
const NAO_RESERVADO = `NOT EXISTS
  (SELECT 1 FROM username_historico h WHERE h.de = ?1 AND h.user_id <> ?2)`;

async function onboarding(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const jaFeito = () => erro(409, "seu perfil já foi configurado. edite pela página de perfil.");
  if (sessao.row.onboarding_ok) return jaFeito();

  const corpo = await lerCorpo(request, OnboardingSchema);
  if (!corpo.ok) return corpo.resposta;
  const { nome, username, avatarUrl, comunidade } = corpo.data;
  try {
    const [{ meta }] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET username = ?1, nome = ?3, avatar_url = COALESCE(?4, avatar_url),
              onboarding_ok = 1, atualizado_em = ?5
        WHERE id = ?2 AND onboarding_ok = 0 AND ${NAO_RESERVADO}`,
      ).bind(username, sessao.user.id, nome, avatarUrl ?? null, agoraIso()),
      gravarAceite(env.DB, sessao.user.id, "TERMOS", true, {
        sql: `EXISTS (SELECT 1 FROM users WHERE id = ? AND onboarding_ok = 1)`,
        binds: [sessao.user.id],
      }),
    ]);
    if (!meta.changes) {
      const atual = await buscarPorId(env.DB, sessao.user.id);
      return atual?.onboarding_ok ? jaFeito() : erro(409, MSG_USERNAME);
    }
  } catch (e) {
    if (violouUnico(e, "users.username")) return erro(409, MSG_USERNAME);
    throw e;
  }
  if (comunidade && sessao.user.role === "JOINER") {
    // O perfil já está salvo: se o pedido falhar, dá para refazer no início ou em preferências
    await pedirComunidade(env.DB, { ...sessao.user, nome, username }, comunidade).catch((e) =>
      console.error("cadastro de comunidade", e),
    );
  }
  return respostaDaConta(env, sessao.user.id);
}

/**
 * Cria a senha (conta que só tinha o Google) ou troca a existente, que precisa ser informada.
 * O UPDATE exige o hash lido no início: se a senha mudou no meio do caminho, nada é gravado.
 * As outras sessões da conta caem; a atual continua.
 */
async function salvarSenha(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const corpo = await lerCorpo(request, SenhaSchema);
  if (!corpo.ok) return corpo.resposta;
  const { novaSenha, senhaAtual } = corpo.data;
  const id = sessao.user.id;
  const hashAtual = sessao.row.password_hash;

  if (hashAtual) {
    if (!senhaAtual) return erro(400, "informe a senha atual.");
    const chave = `senha:${id}`;
    if (!(await tentar(env.DB, chave, LIMITES.senhaConta))) return erro(429, MSG_LIMITE);
    if (!(await conferirSenha(senhaAtual, hashAtual))) return erro(400, "senha atual incorreta.");
    await zerar(env.DB, chave);
  }

  const novoHash = await gerarHashSenha(novaSenha);
  const [gravou] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET password_hash = ?, atualizado_em = ? WHERE id = ? AND password_hash IS ?`,
    ).bind(novoHash, agoraIso(), id, hashAtual),
    env.DB.prepare(
      `DELETE FROM sessoes WHERE user_id = ?1 AND id <> ?2
          AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND password_hash = ?3)`,
    ).bind(id, sessao.sessaoId, novoHash),
  ]);
  if (!gravou.meta.changes) return erro(409, "a senha acabou de ser alterada. tente de novo.");
  return respostaDaConta(env, id);
}

const COLUNA_PERFIL = {
  nome: "nome",
  avatarUrl: "avatar_url",
  telefone: "telefone",
  faves: "faves",
  wishlistUrl: "wishlist_url",
} as const;

/**
 * Salva os campos enviados numa transação só: se o @ for recusado, nada é gravado.
 *
 * Troca de @: a regra dos 30 dias e a reserva são conferidas dentro do próprio UPDATE, então
 * requisições simultâneas não passam juntas. O mesmo @ (inclusive só mudando maiúsculas) não
 * conta como troca.
 */
async function salvarPerfil(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  if (!sessao.row.onboarding_ok) return erro(403, "conclua o seu cadastro primeiro.");
  const corpo = await lerCorpo(request, PerfilSchema);
  if (!corpo.ok) return corpo.resposta;

  const id = sessao.user.id;
  const agora = agoraIso();
  const { username } = corpo.data;
  const campos = (Object.keys(COLUNA_PERFIL) as (keyof typeof COLUNA_PERFIL)[]).filter(
    (k) => corpo.data[k] !== undefined,
  );
  const comandos: D1PreparedStatement[] = [];

  const { whatsappPagamentos, telefone = sessao.row.telefone } = corpo.data;
  if (whatsappPagamentos && !telefoneWhatsApp(telefone ?? "")) {
    return erro(400, "adicione seu WhatsApp com DDD no perfil antes de ativar.");
  }

  if (username !== undefined) {
    const podeTrocar = `(username_trocado_em IS NULL OR username_trocado_em <= ?3)
      AND ${NAO_RESERVADO}`;
    comandos.push(
      env.DB.prepare(
        `INSERT INTO username_historico (id, user_id, de, para, em)
         SELECT ?4, id, username, ?1, ?5 FROM users
          WHERE id = ?2 AND username <> ?1 AND ${podeTrocar}`,
      ).bind(username, id, limiteTrocaUsername(), crypto.randomUUID(), agora),
      env.DB.prepare(
        `UPDATE users SET
            username_trocado_em = CASE WHEN username = ?1 THEN username_trocado_em ELSE ?4 END,
            username = ?1
          WHERE id = ?2 AND (username = ?1 OR (${podeTrocar}))`,
      ).bind(username, id, limiteTrocaUsername(), agora),
    );
  }
  if (campos.length) {
    // Com troca de @ no mesmo pedido, só grava o resto se o @ foi aceito
    const seUsername = username === undefined ? "" : " AND username = ?";
    comandos.push(
      env.DB.prepare(
        `UPDATE users SET ${campos.map((k) => `${COLUNA_PERFIL[k]} = ?`).join(", ")},
                atualizado_em = ? WHERE id = ?${seUsername}`,
      ).bind(
        ...campos.map((k) => corpo.data[k] ?? null),
        agora,
        id,
        ...(username === undefined ? [] : [username]),
      ),
    );
  }

  if (whatsappPagamentos !== undefined) {
    // Guarda a data do primeiro aceite; desligar apaga
    comandos.push(
      env.DB.prepare(
        `UPDATE users SET whatsapp_pagamentos_em =
            CASE WHEN ?1 THEN COALESCE(whatsapp_pagamentos_em, ?2) END WHERE id = ?3`,
      ).bind(whatsappPagamentos ? 1 : 0, agora, id),
    );
  }

  const { capaUrl } = corpo.data;
  if (capaUrl !== undefined) {
    const dona = `SELECT id FROM users WHERE id = ?1 AND (?2 IS NULL OR username = ?2)`;
    comandos.push(
      capaUrl === null
        ? env.DB.prepare(`DELETE FROM perfil_capas WHERE user_id = (${dona})`).bind(
            id,
            username ?? null,
          )
        : env.DB.prepare(
            `INSERT INTO perfil_capas (user_id, imagem, atualizado_em)
             SELECT id, ?3, ?4 FROM (${dona}) WHERE true
             ON CONFLICT(user_id) DO UPDATE SET
               imagem = excluded.imagem, atualizado_em = excluded.atualizado_em`,
          ).bind(id, username ?? null, capaUrl, agora),
    );
  }

  if (comandos.length) {
    try {
      const resultados = await env.DB.batch(comandos);
      if (username !== undefined && !resultados[1].meta.changes) {
        const atual = await buscarPorId(env.DB, id);
        const libera = atual && usernameLiberadoEm(atual);
        if (!libera) return erro(409, MSG_USERNAME);
        const data = new Date(libera).toLocaleDateString("pt-BR", {
          timeZone: "America/Sao_Paulo",
        });
        return erro(409, `você já trocou de @ há pouco tempo. a próxima troca libera em ${data}.`);
      }
    } catch (e) {
      if (violouUnico(e, "users.username")) return erro(409, MSG_USERNAME);
      throw e;
    }
  }
  return respostaDaConta(env, id);
}

// ---------------------------------------------------------------------------
// Roteador
// ---------------------------------------------------------------------------

/** Atende /api/auth/*; devolve null para outras rotas. */
export async function rotasAuth(
  request: Request,
  env: WorkerEnv,
  url: URL,
  exec: ExecutionContext,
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
    case "POST /api/auth/senha/esqueci": {
      const c = await lerCorpo(request, EsqueciSchema);
      return c.ok ? esqueciSenha(request, env, url, exec, c.data.email) : c.resposta;
    }
    case "POST /api/auth/senha/redefinir": {
      const c = await lerCorpo(request, RedefinirSchema);
      return c.ok ? redefinirSenha(request, env, c.data.token, c.data.novaSenha) : c.resposta;
    }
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
    case "POST /api/auth/senha":
      return salvarSenha(request, env, sessao);
    case "PATCH /api/auth/perfil":
      return salvarPerfil(request, env, sessao);
    case "POST /api/auth/aceite":
      await aceitar(request, env, sessao);
      return respostaDaConta(env, sessao.user.id);
    case "PUT /api/auth/tutorial":
      return salvarTutorial(request, env, sessao);
    case "GET /api/auth/dados":
      return exportarDados(env, sessao);
    case "GET /api/auth/exclusao":
      return situacaoExclusao(env, sessao);
    case "POST /api/auth/excluir":
      return excluirConta(request, env, url, sessao);
  }

  return erro(404, "não encontrado.");
}
