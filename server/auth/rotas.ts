/**
 * Rotas de autenticação:
 *
 *   POST  /api/auth/register         { email, password }          → cria JOINER + sessão
 *   POST  /api/auth/login            { email, password }          → sessão; `email` aceita o @
 *   POST  /api/auth/logout                                        → sai da conta em uso; se houver
 *                                                                   outra no aparelho, passa para ela
 *   POST  /api/auth/logout/todas                                  → sai de todas as do aparelho
 *   GET   /api/auth/contas                                        → contas conectadas no aparelho
 *   POST  /api/auth/contas/trocar    { id }                       → passa a usar outra conectada
 *   POST  /api/auth/comunidade       { id }                       → comunidade ativa da sessão
 *   GET   /api/auth/me                                            → { user, needsOnboarding } | 401
 *   PATCH /api/auth/onboarding       { nome, username, avatarUrl?, comunidade?, aceiteTermos, nascimento }
 *   PATCH /api/auth/perfil           { nome?, username?, avatarUrl?, telefone?, faves?, wishlistUrl?, capaUrl? }
 *   POST  /api/auth/senha            { novaSenha, senhaAtual? }   → cria ou troca a senha
 *   POST  /api/auth/senha/esqueci   ·  POST /api/auth/senha/redefinir  (recuperacao.ts)
 *   POST  /api/auth/aceite  ·  GET /api/auth/dados  ·  GET /api/auth/exclusao  ·  POST, DELETE /api/auth/excluir
 *                                                                (../privacidade.ts)
 *   PUT   /api/auth/tutorial         { role, vistos, passo? }     (../tutorial.ts)
 *   GET   /api/auth/google  ·  GET /api/auth/google/callback
 */

import { z } from "zod";
import { ehMaior, pareceEmail, telefoneValido } from "../../src/app/lib/auth";
import { telefoneWhatsApp } from "../../src/app/lib/financeiro-types";
import { linkHttp } from "../../src/app/lib/perfil";
import { agoraIso, erro, json, lerCorpo, naoEncontrado, type WorkerEnv } from "../http";
import { conferirSenha, gastarTempoDeSenha, gerarHashSenha } from "./cripto";
import { callbackGoogle, iniciarGoogle, usernameProvisorio } from "./google";
import { CadastroComunidadeSchema, pedirComunidade } from "../cadastro-comunidade";
import {
  aceitar,
  cancelarExclusao,
  pedirExclusao,
  exportarDados,
  gravarAceite,
  nascimento,
  situacaoExclusao,
  versaoAtual,
} from "../privacidade";
import { limparDataUrl } from "../metadados";
import { salvarTutorial } from "../tutorial";
import { esqueciSenha, redefinirSenha } from "./recuperacao";
import { LIMITES, chaveLogin, devolver, ipDoLimite, tentar, zerar } from "./limite";
import {
  cookieApagado,
  criarSessao,
  encerrarSessao,
  exigirVaga,
  lerSessao,
  listarContas,
  proximaConta,
  sairDeTodas,
  trocarConta,
  type SessaoAberta,
  type SessaoAtual,
} from "./sessao";
import {
  COLUNAS_USER,
  buscarPorEmail,
  buscarPorId,
  comunidadesDaJoiner,
  equipesDaConta,
  limiteTrocaUsername,
  montarSessaoUsuaria,
  registrarAcesso,
  usernameLiberadoEm,
  type UserRow,
} from "./usuario";
import { conferirContexto } from "../rotas";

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
const imagem = z.string().max(MAX_AVATAR, "a imagem é grande demais. use uma de até 700 KB.");
const ehDataUrl = (v: string) => /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(v);

/**
 * Imagem enviada, avatar pronto (onboarding) ou a foto da conta Google. Endereço de outro site, não:
 * ele registraria quem abre o perfil e as listas.
 */
const avatarUrl = imagem
  .refine(
    (v) =>
      ehDataUrl(v) ||
      /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s"'<>]+$/.test(v) ||
      /^[a-z0-9_-]{1,40}$/.test(v),
    "imagem inválida.",
  )
  .transform(limparDataUrl);

const capaUrl = imagem.refine(ehDataUrl, "imagem de capa inválida.").transform(limparDataUrl);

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

const CredenciaisSchema = z.object({
  /** E-mail ou o @ atual (com ou sem o "@", maiúsculas ou não). */
  email: z
    .string({ error: "informe o e-mail ou o @." })
    .trim()
    .toLowerCase()
    .min(1, "informe o e-mail ou o @.")
    .max(254, "e-mail ou @ inválido.")
    .transform((v) => (pareceEmail(v) ? v : `@${v.replace(/^@+/, "")}`)),
  password: z.string().min(1).max(200),
});
const IdSchema = z.object({ id: z.string().min(1).max(100) });
const ComunidadeSchema = IdSchema.extend({ como: z.enum(["EQUIPE", "JOINER"]).optional() });
const RegistroSchema = z.object({ email, password: senhaNova });
const SenhaSchema = z.object({
  novaSenha: senhaNova,
  senhaAtual: z.string().min(1).max(200).optional(),
});
const EsqueciSchema = z.object({ email });
const RedefinirSchema = z.object({ token: z.string().min(20).max(100), novaSenha: senhaNova });
const MSG_TELEFONE = "informe o seu WhatsApp com DDD.";
const telefone = z
  .string({ error: MSG_TELEFONE })
  .trim()
  .max(30, MSG_TELEFONE)
  .refine(telefoneValido, MSG_TELEFONE);
const OnboardingSchema = z.object({
  nome,
  telefone,
  username,
  avatarUrl: avatarUrl.nullish(),
  /** Quem é GOM já pede o cadastro da comunidade junto com o perfil. */
  comunidade: CadastroComunidadeSchema.optional(),
  aceiteTermos: versaoAtual("TERMOS"),
  nascimento,
});
const PerfilSchema = z
  .object({
    nome,
    username,
    avatarUrl: avatarUrl.nullable(),
    /** Pode ser trocado, não apagado. */
    telefone,
    /** Aceita receber avisos de pagamento no WhatsApp. */
    whatsappPagamentos: z.boolean(),
    perfilPrivado: z.boolean(),
    /** Mostra o telefone para a comunidade, no perfil e nos anúncios. */
    telefoneVisivel: z.boolean(),
    faves: textoOpcional(1000),
    wishlistUrl: linkOpcional,
    capaUrl: capaUrl.nullable(),
  })
  .partial();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MSG_CREDENCIAIS = "e-mail, @ ou senha incorretos.";
const MSG_SUSPENSA = "sua conta está suspensa. fale com o suporte da KNODORI.";
const MSG_LIMITE = "muitas tentativas. aguarde alguns minutos e tente de novo.";

const violouUnico = (e: unknown, coluna: string) =>
  e instanceof Error && e.message.includes("UNIQUE") && e.message.includes(coluna);

const cabecalhos = (cookies: string[]) => {
  const headers = new Headers();
  for (const c of cookies) headers.append("set-cookie", c);
  return headers;
};

/** A conta da sessão como está no banco agora, com os cookies de quem acabou de entrar ou trocar. */
async function respostaDaConta(
  env: WorkerEnv,
  { userId, sessaoId, cookies }: Omit<SessaoAberta, "cookies"> & { cookies?: string[] },
) {
  const row = await buscarPorId(env.DB, userId);
  if (!row) return erro(401, "sessão inválida.");
  const conta = await montarSessaoUsuaria(env.DB, row, sessaoId);
  return json(conta, 200, cabecalhos(cookies ?? []));
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function registrar(request: Request, env: WorkerEnv, url: URL) {
  const corpo = await lerCorpo(request, RegistroSchema);
  if (!corpo.ok) return corpo.resposta;
  const { email, password } = corpo.data;
  await exigirVaga(request, env, url);
  // Antes de procurar o e-mail: a resposta "já tem conta" também gasta o limite
  if (!(await tentar(env.DB, `registro:${ipDoLimite(request)}`, LIMITES.registroIp))) {
    return erro(429, MSG_LIMITE);
  }

  const msgExiste = "este e-mail já tem conta. entre com sua senha ou com o google.";
  if (await buscarPorEmail(env.DB, email)) return erro(409, msgExiste);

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
  return respostaDaConta(env, await criarSessao(request, env, url, id));
}

async function entrar(request: Request, env: WorkerEnv, url: URL) {
  const corpo = await lerCorpo(request, CredenciaisSchema);
  if (!corpo.ok) return corpo.resposta;
  const { email, password } = corpo.data;

  const row = await contaDoLogin(env.DB, email);
  // O limite é da conta: tentar pelo e-mail e pelo @ gasta as mesmas tentativas
  const conta = row?.id ?? email;
  const ip = ipDoLimite(request);
  const chaveDaqui = chaveLogin(conta, ip);
  const chaveIp = `ip:${ip}`;
  const chaveConta = chaveLogin(conta);
  // Nesta ordem: o que um limite recusa não gasta os seguintes
  if (
    !(await tentar(env.DB, chaveDaqui, LIMITES.loginConta)) ||
    !(await tentar(env.DB, chaveIp, LIMITES.loginIp)) ||
    !(await tentar(env.DB, chaveConta, LIMITES.loginContaTotal))
  ) {
    return erro(429, MSG_LIMITE);
  }

  const ok = row?.password_hash
    ? await conferirSenha(password, row.password_hash)
    : (await gastarTempoDeSenha(password), false);

  if (!row || !ok) return erro(401, MSG_CREDENCIAIS);
  await zerar(env.DB, chaveDaqui);
  await devolver(env.DB, [chaveIp, chaveConta]);
  // Só depois da senha certa (não revela o status de contas alheias)
  if (row.status === "SUSPENSO") return erro(403, MSG_SUSPENSA);

  await registrarAcesso(env.DB, row.id);
  return respostaDaConta(env, await criarSessao(request, env, url, row.id));
}

/** Conta pelo e-mail ou pelo @ atual. Quem ainda não escolheu o @ só entra pelo e-mail. */
const contaDoLogin = (db: D1Database, login: string) =>
  db
    .prepare(
      `SELECT ${COLUNAS_USER} FROM users
        WHERE ${pareceEmail(login) ? "email = ?" : "username = ? AND onboarding_ok = 1"}`,
    )
    .bind(login)
    .first<UserRow>();

const MSG_USERNAME = "esse @ já está em uso. escolha outro.";

/** O @ (parâmetro ?1) não é o antigo de outra conta (parâmetro ?2 = a própria). */
const NAO_RESERVADO = `NOT EXISTS
  (SELECT 1 FROM username_historico h WHERE h.de = ?1 AND h.user_id <> ?2)`;

async function onboarding(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const jaFeito = () => erro(409, "seu perfil já foi configurado. edite pela página de perfil.");
  if (sessao.row.onboarding_ok) return jaFeito();

  const corpo = await lerCorpo(request, OnboardingSchema);
  if (!corpo.ok) return corpo.resposta;
  const { nome, username, telefone, avatarUrl, comunidade, nascimento } = corpo.data;
  try {
    const [{ meta }] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET username = ?1, nome = ?3, avatar_url = COALESCE(?4, avatar_url),
              telefone = ?6, nascimento = ?7, onboarding_ok = 1, atualizado_em = ?5
        WHERE id = ?2 AND onboarding_ok = 0 AND ${NAO_RESERVADO}`,
      ).bind(username, sessao.user.id, nome, avatarUrl ?? null, agoraIso(), telefone, nascimento),
      gravarAceite(env.DB, sessao.user.id, "TERMOS", ehMaior(nascimento), {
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
  if (comunidade && sessao.user.role !== "ADMIN") {
    // O perfil já está salvo: se o pedido falhar, dá para refazer no início ou em preferências
    await pedirComunidade(env.DB, { ...sessao.user, nome, username }, comunidade).catch((e) =>
      console.error("cadastro de comunidade", e),
    );
  }
  return respostaDaConta(env, desta(sessao));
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
    // Link de recuperação pedido antes da troca deixa de valer
    env.DB.prepare(
      `DELETE FROM senha_tokens WHERE user_id = ?1
          AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND password_hash = ?2)`,
    ).bind(id, novoHash),
  ]);
  if (!gravou.meta.changes) return erro(409, "a senha acabou de ser alterada. tente de novo.");
  return respostaDaConta(env, desta(sessao));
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

  const { perfilPrivado } = corpo.data;
  if (perfilPrivado !== undefined) {
    comandos.push(
      env.DB.prepare(`UPDATE users SET perfil_privado = ? WHERE id = ?`).bind(
        perfilPrivado ? 1 : 0,
        id,
      ),
    );
  }

  const { telefoneVisivel } = corpo.data;
  if (telefoneVisivel !== undefined) {
    if (telefoneVisivel && !telefone) {
      return erro(400, "cadastre seu telefone em editar perfil antes de mostrar.");
    }
    comandos.push(
      env.DB.prepare(`UPDATE users SET telefone_visivel = ? WHERE id = ?`).bind(
        telefoneVisivel ? 1 : 0,
        id,
      ),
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
  return respostaDaConta(env, desta(sessao));
}

/**
 * Comunidade ativa da sessão: uma de cuja equipe a conta faz parte ou uma em que ela é joiner (ou
 * que deixou com compras). Quem é da equipe escolhe também o jeito (`como`): JOINER abre as compras
 * dela ali, e a primeira vez já registra a participação, sem código. Sem `como`, vale a equipe.
 */
async function escolherComunidade(request: Request, env: WorkerEnv, sessao: SessaoAtual) {
  const corpo = await lerCorpo(request, ComunidadeSchema);
  if (!corpo.ok) return corpo.resposta;
  if (sessao.user.role === "ADMIN") throw naoEncontrado();
  const { id, como } = corpo.data;
  const conta = sessao.user.id;
  const daEquipe = await env.DB.prepare(`SELECT ?1 IN (${equipesDaConta("?2")}) AS sim`)
    .bind(id, conta)
    .first<number>("sim");
  if (como === "EQUIPE" && !daEquipe) throw naoEncontrado();
  const joiner = como === "JOINER" || !daEquipe;
  const resultados = await env.DB.batch([
    // A próxima vez que a pessoa entrar começa por aqui
    env.DB.prepare(
      joiner
        ? `UPDATE comunidade_joiners SET ultimo_acesso = ?3 WHERE comunidade_id = ?1 AND joiner_id = ?2`
        : `UPDATE comunidade_membros SET ultimo_acesso = ?3 WHERE comunidade_id = ?1 AND user_id = ?2`,
    ).bind(id, conta, agoraIso()),
    env.DB.prepare(
      `UPDATE sessoes SET comunidade_id = ?1, como_joiner = ?4 WHERE id = ?3 AND user_id = ?2
          AND ?1 IN (${joiner ? comunidadesDaJoiner("?2") : equipesDaConta("?2")})`,
    ).bind(id, conta, sessao.sessaoId, joiner ? 1 : 0),
  ]);
  if (!resultados.at(-1)?.meta.changes) throw naoEncontrado();
  return respostaDaConta(env, desta(sessao));
}

const desta = (s: SessaoAtual) => ({ userId: s.user.id, sessaoId: s.sessaoId });

/** Rotas que valem para qualquer aba: leem, trocam ou encerram a sessão que estiver em uso. */
const SEM_CONTEXTO = new Set([
  "GET /api/auth/me",
  "GET /api/auth/contas",
  "POST /api/auth/comunidade",
]);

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
      return iniciarGoogle(request, env, url);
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

  if (rota === "POST /api/auth/logout/todas") {
    return json({ ok: true }, 200, cabecalhos(await sairDeTodas(request, env, url)));
  }
  if (rota === "POST /api/auth/contas/trocar") {
    const c = await lerCorpo(request, IdSchema);
    if (!c.ok) return c.resposta;
    return respostaDaConta(env, await trocarConta(request, env, url, c.data.id));
  }

  const sessao = await lerSessao(request, env, url);

  if (rota === "POST /api/auth/logout") {
    if (sessao) await encerrarSessao(env, sessao.sessaoId);
    const proxima = await proximaConta(request, env, url);
    return json(
      { outraConta: !!proxima },
      200,
      cabecalhos(proxima?.cookies ?? [cookieApagado(env, url)]),
    );
  }
  if (!sessao && rota === "GET /api/auth/me") {
    const proxima = await proximaConta(request, env, url);
    if (proxima) return respostaDaConta(env, proxima);
  }

  if (!sessao)
    return json({ message: "sem sessão." }, 401, { "set-cookie": cookieApagado(env, url) });

  if (!SEM_CONTEXTO.has(rota)) conferirContexto(request, sessao.user);

  switch (rota) {
    case "GET /api/auth/contas":
      return json(await listarContas(request, env, url, sessao.sessaoId));
    case "POST /api/auth/comunidade":
      return escolherComunidade(request, env, sessao);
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
      return respostaDaConta(env, desta(sessao));
    case "PUT /api/auth/tutorial":
      return salvarTutorial(request, env, sessao);
    case "GET /api/auth/dados":
      return exportarDados(env, sessao);
    case "GET /api/auth/exclusao":
      return situacaoExclusao(env, sessao);
    case "POST /api/auth/excluir":
      await pedirExclusao(request, env, sessao);
      return respostaDaConta(env, desta(sessao));
    case "DELETE /api/auth/excluir":
      await cancelarExclusao(env, sessao);
      return respostaDaConta(env, desta(sessao));
  }

  return erro(404, "não encontrado.");
}
