/**
 * Usuária autenticada: leitura do banco no formato AuthUser que o Angular usa.
 */

import type { ProgressoTutorial } from "../../src/app/lib/tutorial";
import { DIAS_TROCA_USERNAME, type AuthUser, type UserRole } from "../../src/app/lib/auth";
import { VERSOES, type DocumentoAceite } from "../../src/app/lib/legal";
import type { PapelComunidade } from "../../src/app/lib/comunidade-types";

/** Colunas de `users` que a autenticação lê. */
export interface UserRow {
  id: string;
  email: string;
  username: string;
  username_trocado_em: string | null;
  nome: string;
  role: UserRole;
  status: "ATIVO" | "SUSPENSO";
  avatar_url: string | null;
  telefone: string | null;
  whatsapp_pagamentos_em: string | null;
  faves: string | null;
  wishlist_url: string | null;
  onboarding_ok: number;
  password_hash: string | null;
  google_sub: string | null;
  email_verificado: number;
  aceitou_termos: number;
  aceitou_gom: number;
  /** JSON do progresso no role atual; null se o tutorial ainda não abriu. */
  tutorial: string | null;
}

const aceitou = (doc: DocumentoAceite) =>
  `EXISTS (SELECT 1 FROM aceites a WHERE a.user_id = users.id AND a.documento = '${doc}'
     AND a.versao = '${VERSOES[doc]}')`;

export const COLUNAS_USER =
  "id, email, username, username_trocado_em, nome, role, status, avatar_url, telefone, whatsapp_pagamentos_em, faves, wishlist_url, " +
  `onboarding_ok, password_hash, google_sub, email_verificado, ${aceitou("TERMOS")} AS aceitou_termos, ` +
  `${aceitou("GOM")} AS aceitou_gom, ` +
  `(SELECT json_object('vistos', json(t.vistos), 'passo', t.passo) FROM tutoriais t
     WHERE t.user_id = users.id AND t.role = users.role) AS tutorial`;

const DIA_MS = 24 * 60 * 60 * 1000;

/** Trocas feitas depois deste instante ainda bloqueiam uma nova. */
export const limiteTrocaUsername = () =>
  new Date(Date.now() - DIAS_TROCA_USERNAME * DIA_MS).toISOString();

/** Quando a próxima troca de @ será liberada; undefined se já pode trocar. */
export function usernameLiberadoEm(row: Pick<UserRow, "username_trocado_em">): string | undefined {
  if (!row.username_trocado_em) return undefined;
  const libera = Date.parse(row.username_trocado_em) + DIAS_TROCA_USERNAME * DIA_MS;
  return libera > Date.now() ? new Date(libera).toISOString() : undefined;
}

export interface EquipeRow {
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

/** Comunidade e papel de uma conta da equipe. `conta` é SQL: "?" ou uma subconsulta. */
export const equipeSql = (conta: string) =>
  `SELECT m.papel, c.id AS comunidade_id, c.nome AS comunidade_nome, c.gom_id
     FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
    WHERE m.user_id = ${conta} AND m.status = 'ATIVO'`;

/**
 * Monta o AuthUser (com comunidade e papel, para GOM) a partir da linha de `users`. `lida` é a
 * equipe que já veio com a sessão; sem ela, a função busca.
 */
export async function montarSessaoUsuaria(
  db: D1Database,
  row: UserRow,
  lida?: EquipeRow | null,
): Promise<SessaoUsuaria> {
  const liberadoEm = usernameLiberadoEm(row);
  const aceitesPendentes: DocumentoAceite[] = [];
  if (!row.aceitou_termos) aceitesPendentes.push("TERMOS");
  if (row.role === "GOM" && !row.aceitou_gom) aceitesPendentes.push("GOM");
  const user: AuthUser = {
    id: row.id,
    email: row.email,
    username: row.onboarding_ok ? row.username : "",
    nome: row.nome,
    role: row.role,
    temSenha: !!row.password_hash,
    aceitesPendentes,
    ...(row.tutorial ? { tutorial: JSON.parse(row.tutorial) as ProgressoTutorial } : {}),
    ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
    ...(row.telefone ? { telefone: row.telefone } : {}),
    ...(row.whatsapp_pagamentos_em ? { whatsappPagamentos: true } : {}),
    ...(row.faves ? { faves: row.faves } : {}),
    ...(row.wishlist_url ? { wishlistUrl: row.wishlist_url } : {}),
    ...(liberadoEm ? { usernameLiberadoEm: liberadoEm } : {}),
  };

  if (row.role === "GOM") {
    const equipe =
      lida === undefined ? await db.prepare(equipeSql("?")).bind(row.id).first<EquipeRow>() : lida;
    if (equipe) {
      user.gomId = equipe.gom_id;
      user.comunidadeId = equipe.comunidade_id;
      user.comunidadeNome = equipe.comunidade_nome;
      user.papel = equipe.papel;
    }
  }

  // Perfil por configurar, conta sem senha (só Google) ou documento sem aceite: falta uma etapa
  return {
    user,
    needsOnboarding: !row.onboarding_ok || !row.password_hash || aceitesPendentes.length > 0,
  };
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
