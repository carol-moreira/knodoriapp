/**
 * Utilitários HTTP do Worker: respostas JSON, cookies, origem pública e checagem de CSRF.
 */

import type { z } from "zod";

/** Variáveis opcionais do Worker (definidas em .dev.vars / `wrangler secret put`). */
export interface EnvAuth {
  /** OAuth Client ID do Google Cloud Console. */
  GOOGLE_CLIENT_ID?: string;
  /** OAuth Client Secret (sempre como secret, nunca em wrangler.jsonc). */
  GOOGLE_CLIENT_SECRET?: string;
  /**
   * Origem que o navegador enxerga. Só é preciso no dev com `ng serve`
   * (http://localhost:4200, que faz proxy de /api para o Worker na :8787).
   * Em produção o Worker usa a própria origem da requisição.
   */
  APP_URL?: string;
  /** E-mail (recuperação de senha): chave da Resend e remetente de um domínio verificado nela. */
  RESEND_API_KEY?: string;
  EMAIL_REMETENTE?: string;
  /** Push: par de chaves (npm run vapid) e contato ("mailto:…" ou "https://…"). */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** WhatsApp Cloud API. Sem token, a GOM envia pelo próprio WhatsApp. */
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_ID?: string;
  WHATSAPP_TEMPLATE?: string;
  WHATSAPP_API_VERSAO?: string;
}

export type WorkerEnv = Env & EnvAuth;

export const json = (body: unknown, status = 200, headers: HeadersInit = {}) => {
  const h = new Headers(headers);
  h.set("content-type", "application/json; charset=utf-8");
  h.set("cache-control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
};

export const erro = (status: number, message: string) => json({ message }, status);

/** Erro com status HTTP: lançado em qualquer ponto do handler, vira resposta no worker.ts. */
export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Registro inexistente ou de outra pessoa/comunidade: sempre a mesma resposta. */
export const naoEncontrado = () => new ErroHttp(404, "não encontrado.");

/** Corpo JSON validado, ou ErroHttp 400. */
export async function corpo<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ErroHttp(400, "JSON inválido.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ErroHttp(400, parsed.error.issues[0]?.message ?? "entrada inválida.");
  }
  return parsed.data;
}

/** Lê e valida o corpo JSON. Devolve os dados ou uma Response 400 pronta. */
export async function lerCorpo<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; resposta: Response }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, resposta: erro(400, "JSON inválido.") };
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      resposta: erro(400, parsed.error.issues[0]?.message ?? "entrada inválida."),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Origem pública do app (a que aparece na barra do navegador). */
export function origemPublica(env: WorkerEnv, url: URL): string {
  return (env.APP_URL?.replace(/\/+$/, "") || url.origin).toLowerCase();
}

/** Em HTTPS os cookies levam `Secure` e o prefixo `__Host-`. */
export const emHttps = (env: WorkerEnv, url: URL) => origemPublica(env, url).startsWith("https:");

export function lerCookie(request: Request, nome: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const parte of header.split(";")) {
    const i = parte.indexOf("=");
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === nome) return decodeURIComponent(parte.slice(i + 1).trim());
  }
  return null;
}

/** Monta um Set-Cookie HttpOnly + SameSite=Lax, válido no site inteiro. */
export function montarCookie(
  nome: string,
  valor: string,
  opcoes: { maxAgeSeg: number; seguro: boolean },
): string {
  const partes = [
    `${nome}=${encodeURIComponent(valor)}`,
    "Path=/",
    `Max-Age=${opcoes.maxAgeSeg}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (opcoes.seguro) partes.push("Secure");
  return partes.join("; ");
}

/**
 * Proteção contra CSRF para métodos que alteram dados. O cookie de sessão já é SameSite=Lax;
 * além disso, uma requisição vinda de outro site é recusada pelo Origin / Sec-Fetch-Site.
 * Clientes fora do navegador (curl) não mandam esses headers e não carregam o cookie de
 * ninguém, então passam.
 */
export function origemPermitida(request: Request, env: WorkerEnv, url: URL): boolean {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
    return true;
  }
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const permitidas = new Set([url.origin.toLowerCase(), origemPublica(env, url)]);
  return permitidas.has(origin.toLowerCase());
}

export const ipDe = (request: Request) =>
  request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "local";

export const agoraIso = () => new Date().toISOString();
