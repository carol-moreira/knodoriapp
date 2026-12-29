/**
 * Aviso de pagamento pela API oficial do WhatsApp (Meta, Cloud API). Fora de uma conversa aberta
 * a Meta só aceita modelos aprovados; o texto e os parâmetros estão em docs/guia-de-uso-e-testes.pdf.
 */

import type { WorkerEnv } from "./http";

export const whatsappLigado = (env: WorkerEnv) => !!(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_ID);

/** Parâmetro de modelo não aceita quebra de linha, tab nem vários espaços seguidos. */
const limpo = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200) || "-";

/** Devolve o id da mensagem aceita pela Meta, ou null se o envio falhou. */
export async function enviarPagamentoLiberado(
  env: WorkerEnv,
  para: string,
  parametros: { nome: string; comunidade: string; valor: string },
): Promise<string | null> {
  const versao = env.WHATSAPP_API_VERSAO || "v23.0";
  try {
    const r = await fetch(
      `https://graph.facebook.com/${versao}/${env.WHATSAPP_PHONE_ID}/messages`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: para,
          type: "template",
          template: {
            name: env.WHATSAPP_TEMPLATE || "pagamento_liberado",
            language: { code: "pt_BR" },
            components: [
              {
                type: "body",
                parameters: [parametros.nome, parametros.comunidade, parametros.valor].map((t) => ({
                  type: "text",
                  text: limpo(t),
                })),
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const j = (await r.json().catch(() => null)) as {
      messages?: { id?: string }[];
      error?: { code?: number; message?: string };
    } | null;
    if (r.ok && j?.messages?.[0]?.id) return j.messages[0].id;
    console.error("WhatsApp recusou o envio", r.status, j?.error?.code, j?.error?.message);
  } catch (e) {
    console.error("falha ao chamar o WhatsApp", e);
  }
  return null;
}
