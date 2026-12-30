/** Peças usadas por todos os domínios: ids, autoria, auditoria, notificações e avatar em listas. */

import type { AuthUser, UserRole } from "../src/app/lib/auth";
import type { AreaAuditoria, Autoria } from "../src/app/lib/autoria";
import type { TipoNotificacao } from "../src/app/lib/notificacoes-types";
import { ErroHttp } from "./http";

export const novoId = (prefixo: string) => `${prefixo}_${crypto.randomUUID()}`;

/** "logos/log_…" (coluna `logo_key`, que é a chave no R2) → endereço da imagem. */
export const urlDaLogo = (chave: string | null | undefined): string | undefined =>
  chave ? `/api/${chave}` : undefined;

/** Autoria a partir das colunas de um JOIN com users; undefined se ninguém assinou. */
export const autoria = (
  id: string | null,
  nome: string | null,
  username: string | null,
  em: string | null,
): Autoria | undefined =>
  id && em ? { id, nome: nome ?? "", username: username ?? "", em } : undefined;

/**
 * Avatar para listas: a foto enviada (data URL de até 700 KB) vira o endereço de
 * GET /api/avatares/:id; foto do Google e avatar pronto vão como estão.
 */
export const avatarSql = (u: string) =>
  `CASE WHEN ${u}.avatar_url LIKE 'data:%' THEN '/api/avatares/' || ${u}.id ELSE ${u}.avatar_url END`;

/** Registro de auditoria: quem fez o quê, sempre com a conta da sessão. */
export function auditar(
  db: D1Database,
  user: Pick<AuthUser, "id" | "comunidadeId">,
  area: AreaAuditoria,
  texto: string,
  entidadeId?: string,
  comunidadeId: string | null = user.comunidadeId ?? null,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO auditoria (id, area, texto, autor_id, comunidade_id, entidade_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(novoId("aud"), area, texto.slice(0, 1000), user.id, comunidadeId, entidadeId ?? null);
}

export interface Aviso {
  tipo: TipoNotificacao;
  titulo: string;
  mensagem: string;
  link?: string;
}

const COLUNAS_NOTIF = "id, user_id, role, type, title, message, link_url, comunidade_id";
const ID_NOTIF = "'ntf_' || lower(hex(randomblob(16)))";

/**
 * Notifica uma pessoa. `comunidadeId` diz de qual comunidade é o aviso: abri-lo troca para ela. Fica
 * null quando a pessoa não faz parte da comunidade.
 */
export const notificar = (
  db: D1Database,
  userId: string,
  a: Aviso & { comunidadeId: string | null },
  role: UserRole = "JOINER",
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO notifications (${COLUNAS_NOTIF}) SELECT ${ID_NOTIF}, ?1, ?2, ?3, ?4, ?5, ?6, ?7
        -- Quem é responsável não tem o acesso de joiner na própria comunidade
        WHERE NOT (?2 = 'JOINER' AND EXISTS (SELECT 1 FROM comunidades WHERE id = ?7 AND gom_id = ?1))`,
    )
    .bind(userId, role, a.tipo, a.titulo, a.mensagem, a.link ?? null, a.comunidadeId);

/** Notifica cada pessoa da equipe de uma comunidade, menos quem está sem o acesso de GOM. */
export const notificarEquipe = (
  db: D1Database,
  comunidadeId: string,
  a: Aviso,
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO notifications (${COLUNAS_NOTIF})
       SELECT ${ID_NOTIF}, user_id, 'GOM', ?, ?, ?, ?, comunidade_id FROM comunidade_membros
        WHERE comunidade_id = ? AND status = 'ATIVO'
          AND user_id IN (SELECT id FROM users WHERE role = 'GOM')`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null, comunidadeId);

/** Notifica todos os admins da plataforma. */
export const notificarAdmins = (db: D1Database, a: Aviso): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO notifications (${COLUNAS_NOTIF})
       SELECT ${ID_NOTIF}, id, 'ADMIN', ?, ?, ?, ?, NULL FROM users
        WHERE role = 'ADMIN' AND status = 'ATIVO'`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null);

/** Reais → centavos inteiros. */
export const centavos = (v: number) => Math.round(v * 100);

export const brl = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Data e hora de Brasília, para textos de notificação. */
export const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export const violouUnique = (e: unknown, coluna = "") =>
  e instanceof Error && e.message.includes("UNIQUE") && e.message.includes(coluna);

/**
 * Transação condicionada: os `comandos` só valem se `condicao` for verdadeira no momento em que
 * o banco os executa. Senão nada é gravado e a resposta é 409 com `mensagem`. É assim que dois
 * cliques simultâneos não confirmam o mesmo item, repasse ou envio duas vezes.
 */
export async function transacao(
  db: D1Database,
  condicao: { sql: string; binds: unknown[] },
  mensagem: string,
  comandos: D1PreparedStatement[],
): Promise<D1Result[]> {
  // json() com texto inválido gera um erro, e um erro desfaz o batch inteiro
  const guarda = db
    .prepare(`SELECT CASE WHEN (${condicao.sql}) THEN 1 ELSE json('conflito') END`)
    .bind(...condicao.binds);
  try {
    return (await db.batch([guarda, ...comandos])).slice(1);
  } catch (e) {
    if (e instanceof Error && e.message.includes("malformed JSON")) {
      throw new ErroHttp(409, mensagem);
    }
    throw e;
  }
}
