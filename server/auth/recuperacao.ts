/**
 * Recuperação de senha:
 *   POST /api/auth/senha/esqueci    { email }             → sempre a mesma resposta
 *   POST /api/auth/senha/redefinir  { token, novaSenha }  → troca a senha e derruba as sessões
 *
 * O link vale uma vez, por 1 hora. O banco guarda só o SHA-256 do token, e no link ele vai no
 * fragmento (#), que o navegador não manda para servidor nenhum.
 */

import { enviarEmail, exigirEmail } from "../email";
import { agoraIso, erro, json, origemPublica, type WorkerEnv } from "../http";
import { gerarHashSenha, sha256Hex, tokenAleatorio } from "./cripto";
import { LIMITES, LOGINS_DA_CONTA, chaveLogin, ipDoLimite, tentar } from "./limite";
import { buscarPorEmail } from "./usuario";

const VALIDADE_MIN = 60;

export async function esqueciSenha(
  request: Request,
  env: WorkerEnv,
  url: URL,
  exec: ExecutionContext,
  email: string,
): Promise<Response> {
  const origem = origemPublica(env, url);
  exigirEmail(env, origem);
  if (!(await tentar(env.DB, `esqueci-ip:${ipDoLimite(request)}`, LIMITES.esqueciIp))) {
    return erro(429, "muitas tentativas. aguarde alguns minutos e tente de novo.");
  }
  // Depois da resposta: o tempo não revela se o e-mail tem conta
  exec.waitUntil(
    mandarLink(env, origem, email).catch((e) => console.error("recuperação de senha", e)),
  );
  return json({ ok: true });
}

async function mandarLink(env: WorkerEnv, origem: string, email: string): Promise<void> {
  const row = await buscarPorEmail(env.DB, email);
  if (!row || row.status === "SUSPENSO") return;
  if (!(await tentar(env.DB, `esqueci:${row.id}`, LIMITES.esqueciConta))) return;

  const token = tokenAleatorio();
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM senha_tokens WHERE expira_em < ?`).bind(agoraIso()),
    env.DB.prepare(`INSERT INTO senha_tokens (id, user_id, expira_em) VALUES (?, ?, ?)`).bind(
      await sha256Hex(token),
      row.id,
      new Date(Date.now() + VALIDADE_MIN * 60_000).toISOString(),
    ),
  ]);
  const link = `${origem}/redefinir-senha#token=${token}`;
  await enviarEmail(env, origem, {
    para: row.email,
    assunto: "redefina sua senha da KNODORI",
    texto:
      `oi! recebemos um pedido para redefinir a senha da sua conta na KNODORI.\n\n` +
      `abra este link para criar uma nova (vale por 1 hora e só uma vez):\n${link}\n\n` +
      `se não foi você, ignore este e-mail: sua senha continua a mesma.`,
    html:
      `<div style="font-family:sans-serif;max-width:480px;margin:auto;color:#222">` +
      `<h2>redefinir sua senha</h2>` +
      `<p>oi! recebemos um pedido para redefinir a senha da sua conta na KNODORI.</p>` +
      `<p><a href="${link}" style="display:inline-block;background:#023850;color:#fff;` +
      `padding:12px 20px;border-radius:12px;text-decoration:none">criar nova senha</a></p>` +
      `<p style="font-size:13px;color:#666">o link vale por 1 hora e só pode ser usado uma vez. ` +
      `se não foi você, ignore este e-mail: sua senha continua a mesma.</p></div>`,
  });
}

/** Quem abriu o link comprovou o e-mail, então ele passa a contar como verificado. */
export async function redefinirSenha(
  request: Request,
  env: WorkerEnv,
  token: string,
  novaSenha: string,
): Promise<Response> {
  if (!(await tentar(env.DB, `redefinir-ip:${ipDoLimite(request)}`, LIMITES.esqueciIp))) {
    return erro(429, "muitas tentativas. aguarde alguns minutos e tente de novo.");
  }
  const id = await sha256Hex(token);
  const invalido = () => erro(400, "este link venceu ou já foi usado. peça um novo.");
  const dona = `(SELECT user_id FROM senha_tokens WHERE id = ?1 AND expira_em > ?2)`;
  const agora = agoraIso();
  // Evita calcular o hash (caro) para token inventado
  const conta = await env.DB.prepare(`SELECT id FROM users WHERE status = 'ATIVO' AND id = ${dona}`)
    .bind(id, agora)
    .first<{ id: string }>();
  if (!conta) return invalido();

  const hash = await gerarHashSenha(novaSenha);
  const [gravou] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET password_hash = ?3, email_verificado = 1, atualizado_em = ?2
        WHERE id = ${dona}`,
    ).bind(id, agora, hash),
    env.DB.prepare(`DELETE FROM sessoes WHERE user_id = ${dona}`).bind(id, agora),
    // Por último: os comandos acima dependem do token. Os outros links da conta caem junto.
    env.DB.prepare(`DELETE FROM senha_tokens WHERE user_id = ${dona}`).bind(id, agora),
  ]);
  if (!gravou.meta.changes) return invalido();
  await env.DB.prepare(LOGINS_DA_CONTA).bind(chaveLogin(conta.id)).run();
  return json({ ok: true });
}
