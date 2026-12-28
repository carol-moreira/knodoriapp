/** Peças usadas por todos os domínios: ids, autoria, auditoria, notificações e avatar em listas. */

import type { AuthUser, UserRole } from "../src/app/lib/auth";
import type { AreaAuditoria, Autoria } from "../src/app/lib/autoria";
import type { TipoNotificacao } from "../src/app/lib/notificacoes-types";

export const novoId = (prefixo: string) => `${prefixo}_${crypto.randomUUID()}`;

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
  user: AuthUser,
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

const COLUNAS_NOTIF = "id, user_id, role, type, title, message, link_url";
const ID_NOTIF = "'ntf_' || lower(hex(randomblob(16)))";

/** Notifica uma pessoa. */
export const notificar = (
  db: D1Database,
  userId: string,
  a: Aviso,
  role: UserRole = "JOINER",
): D1PreparedStatement =>
  db
    .prepare(`INSERT INTO notifications (${COLUNAS_NOTIF}) SELECT ${ID_NOTIF}, ?, ?, ?, ?, ?, ?`)
    .bind(userId, role, a.tipo, a.titulo, a.mensagem, a.link ?? null);

/** Notifica cada pessoa da equipe (dona e admins ativas) de uma comunidade. */
export const notificarEquipe = (
  db: D1Database,
  comunidadeId: string,
  a: Aviso,
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO notifications (${COLUNAS_NOTIF})
       SELECT ${ID_NOTIF}, user_id, 'GOM', ?, ?, ?, ? FROM comunidade_membros
        WHERE comunidade_id = ? AND status = 'ATIVO' AND user_id IS NOT NULL`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null, comunidadeId);

/** Notifica todos os admins da plataforma. */
export const notificarAdmins = (db: D1Database, a: Aviso): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO notifications (${COLUNAS_NOTIF})
       SELECT ${ID_NOTIF}, id, 'ADMIN', ?, ?, ?, ? FROM users
        WHERE role = 'ADMIN' AND status = 'ATIVO'`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null);
