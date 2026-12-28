/**
 * Usuária autenticada: leitura do banco no formato AuthUser que o Angular usa.
 */

import type { AuthUser, UserRole } from "../../src/app/lib/auth";
import type { PapelComunidade } from "../../src/app/lib/comunidade-types";

/** Colunas de `users` que a autenticação lê. */
export interface UserRow {
  id: string;
  email: string;
  username: string;
  nome: string;
  role: UserRole;
  status: "ATIVO" | "SUSPENSO";
  avatar_url: string | null;
  telefone: string | null;
  faves: string | null;
  wishlist_url: string | null;
  onboarding_ok: number;
  password_hash: string | null;
  google_sub: string | null;
  email_verificado: number;
}

export const COLUNAS_USER =
  "id, email, username, nome, role, status, avatar_url, telefone, faves, wishlist_url, " +
  "onboarding_ok, password_hash, google_sub, email_verificado";

interface EquipeRow {
  papel: PapelComunidade;
  comunidade_id: string;
  comunidade_nome: string;
  gom_id: string;
}

export interface SessaoUsuaria {
  user: AuthUser;
  needsOnboarding: boolean;
}

export const buscarPorId = (db: D1Database, id: string) =>
  db.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE id = ?`).bind(id).first<UserRow>();

export const buscarPorEmail = (db: D1Database, email: string) =>
  db.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE email = ?`).bind(email).first<UserRow>();

/** Monta o AuthUser (com comunidade e papel, para GOM) a partir da linha de `users`. */
export async function montarSessaoUsuaria(db: D1Database, row: UserRow): Promise<SessaoUsuaria> {
  const user: AuthUser = {
    id: row.id,
    email: row.email,
    username: row.onboarding_ok ? row.username : "",
    nome: row.nome,
    role: row.role,
    ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
    ...(row.telefone ? { telefone: row.telefone } : {}),
    ...(row.faves ? { faves: row.faves } : {}),
    ...(row.wishlist_url ? { wishlistUrl: row.wishlist_url } : {}),
  };

  if (row.role === "GOM") {
    const equipe = await db
      .prepare(
        `SELECT m.papel, c.id AS comunidade_id, c.nome AS comunidade_nome, c.gom_id
           FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
          WHERE m.user_id = ? AND m.status = 'ATIVO'`,
      )
      .bind(row.id)
      .first<EquipeRow>();
    if (equipe) {
      user.gomId = equipe.gom_id;
      user.comunidadeId = equipe.comunidade_id;
      user.comunidadeNome = equipe.comunidade_nome;
      user.papel = equipe.papel;
    }
  }

  return { user, needsOnboarding: !row.onboarding_ok };
}

/**
 * Convite de equipe (admin cadastrada pela dona em Ajustes › comunidade): vincula a conta à
 * comunidade e a torna GOM. Só para e-mail VERIFICADO — senão qualquer pessoa poderia criar
 * uma conta com o e-mail convidado e entrar na equipe.
 */
export async function vincularConvites(db: D1Database, row: UserRow): Promise<void> {
  if (!row.email_verificado || row.role === "ADMIN") return;
  const convite = await db
    .prepare(
      `SELECT id FROM comunidade_membros
        WHERE email = ? AND user_id IS NULL AND status = 'CONVIDADO'`,
    )
    .bind(row.email)
    .first<{ id: string }>();
  if (!convite) return;
  await db.batch([
    db
      .prepare(
        `UPDATE comunidade_membros
            SET user_id = ?, status = 'ATIVO',
                ultimo_acesso = strftime('%Y-%m-%dT%H:%M:%fZ','now')
          WHERE id = ?`,
      )
      .bind(row.id, convite.id),
    db.prepare(`UPDATE users SET role = 'GOM' WHERE id = ?`).bind(row.id),
  ]);
  row.role = "GOM";
}

/** Último acesso da usuária (e, para a equipe, em comunidade_membros). */
export async function registrarAcesso(db: D1Database, userId: string): Promise<void> {
  const agora = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE users SET ultima_atividade = ? WHERE id = ?`).bind(agora, userId),
    db
      .prepare(`UPDATE comunidade_membros SET ultimo_acesso = ? WHERE user_id = ?`)
      .bind(agora, userId),
  ]);
}
