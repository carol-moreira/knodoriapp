/**
 * Tabela de rotas do Worker com autorização obrigatória.
 *
 * Cada rota declara quem pode chamá-la (`roles`); o despacho responde 401 sem sessão, 403 com o
 * role errado (ou cadastro incompleto) e só então executa o handler. O filtro de dono ou de
 * comunidade é do handler, que responde 404 para registro alheio (`naoEncontrado()`).
 */

import { z } from "zod";
import { CABECALHO_CONTEXTO, contextoDe, type AuthUser, type UserRole } from "../src/app/lib/auth";
import { lerSessao, type SessaoAtual } from "./auth/sessao";
import { ErroHttp, erro, type WorkerEnv } from "./http";

export interface Ctx {
  request: Request;
  env: WorkerEnv;
  db: D1Database;
  url: URL;
  sessao: SessaoAtual;
  user: AuthUser;
  /** Segmentos ":nome" do caminho, já decodificados. */
  params: Record<string, string>;
}

export type Handler = (ctx: Ctx) => Promise<Response>;

export interface Rota {
  metodo: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Ex.: "/api/cegs/:id/itens". */
  caminho: string;
  roles: readonly UserRole[];
  handler: Handler;
}

export const TODAS: readonly UserRole[] = ["ADMIN", "GOM", "JOINER"];

export const rota = (
  metodo: Rota["metodo"],
  caminho: string,
  roles: readonly UserRole[],
  handler: Handler,
): Rota => ({ metodo, caminho, roles, handler });

/** Compara o caminho com o padrão; devolve os params ou null. */
function casar(padrao: string, pathname: string): Record<string, string> | null {
  const a = padrao.split("/");
  const b = pathname.replace(/\/+$/, "").split("/");
  if (a.length !== b.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(":")) {
      try {
        params[a[i].slice(1)] = decodeURIComponent(b[i]);
      } catch {
        return null;
      }
      if (!b[i]) return null;
    } else if (a[i] !== b[i]) {
      return null;
    }
  }
  return params;
}

/**
 * A tela que chamou ainda é da conta e da comunidade desta sessão? Outra aba pode ter trocado, e
 * uma ação feita na tela antiga não pode ser gravada na conta ou na comunidade nova.
 */
export function conferirContexto(request: Request, user: AuthUser): void {
  const daAba = request.headers.get(CABECALHO_CONTEXTO);
  if (daAba && daAba !== contextoDe(user)) {
    throw new ErroHttp(412, "você trocou de conta ou de comunidade em outra aba.");
  }
}

/**
 * Sessão com um dos roles, ou ErroHttp 401/403. Conta com cadastro incompleto não acessa dados.
 */
export async function exigirRole(
  request: Request,
  env: WorkerEnv,
  url: URL,
  roles: readonly UserRole[],
): Promise<SessaoAtual> {
  const sessao = await lerSessao(request, env, url);
  if (!sessao) throw new ErroHttp(401, "sem sessão.");
  conferirContexto(request, sessao.user);
  if (sessao.needsOnboarding) throw new ErroHttp(403, "conclua o seu cadastro primeiro.");
  if (!roles.includes(sessao.user.role)) throw new ErroHttp(403, "sem permissão.");
  return sessao;
}

/** Comunidade da GOM logada (sempre da sessão). GOM sem comunidade não acessa dados. */
export function comunidadeDaSessao(user: AuthUser): string {
  if (!user.comunidadeId) throw new ErroHttp(403, "sua conta não está em uma comunidade.");
  return user.comunidadeId;
}

/** Comunidade em que a joiner está; "" (que não casa com nenhuma) se ela ainda não tem uma. */
export const comunidadeAtiva = (user: AuthUser): string => user.comunidadeId ?? "";

/** Id que o aparelho dá a cada mensagem enviada: repetir o envio não cria outra. */
export const idDoEnvio = z.uuid().optional();

/** `?desde=` (ISO) das leituras incrementais dos chats; "" traz tudo. */
export function desdeDe({ url }: Ctx): string {
  const desde = url.searchParams.get("desde") ?? "";
  if (desde && !z.iso.datetime().safeParse(desde).success) {
    throw new ErroHttp(400, "instante inválido.");
  }
  return desde;
}

/** Despacha a requisição; null quando nenhuma rota tem esse caminho. */
export async function despachar(
  rotas: readonly Rota[],
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response | null> {
  let caminhoExiste = false;
  for (const r of rotas) {
    const params = casar(r.caminho, url.pathname);
    if (!params) continue;
    caminhoExiste = true;
    if (r.metodo !== request.method) continue;
    const sessao = await exigirRole(request, env, url, r.roles);
    return r.handler({ request, env, db: env.DB, url, sessao, user: sessao.user, params });
  }
  return caminhoExiste ? erro(405, "método não permitido.") : null;
}
