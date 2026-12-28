/** Envio de e-mail pela API da Resend. Sem chave, só o ambiente local funciona (link no console). */

import { ErroHttp, type WorkerEnv } from "./http";

export interface Email {
  para: string;
  assunto: string;
  texto: string;
  html: string;
}

const ehLocal = (origem: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origem);

/** Falha cedo, e igual para qualquer e-mail, quando o servidor não consegue enviar. */
export function exigirEmail(env: WorkerEnv, origem: string): void {
  if ((!env.RESEND_API_KEY || !env.EMAIL_REMETENTE) && !ehLocal(origem)) {
    console.error("RESEND_API_KEY / EMAIL_REMETENTE não configurados");
    throw new ErroHttp(503, "o envio de e-mail está indisponível. fale com o suporte.");
  }
}

export async function enviarEmail(env: WorkerEnv, origem: string, e: Email): Promise<void> {
  if (!env.RESEND_API_KEY || !env.EMAIL_REMETENTE) {
    // O texto leva o link secreto: só pode ir para o console da própria máquina
    if (ehLocal(origem)) console.log(`[e-mail local] ${e.para} · ${e.assunto}\n${e.texto}`);
    return;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_REMETENTE,
      to: [e.para],
      subject: e.assunto,
      text: e.texto,
      html: e.html,
    }),
  });
  if (!r.ok) console.error("falha ao enviar e-mail", r.status, (await r.text()).slice(0, 300));
}
