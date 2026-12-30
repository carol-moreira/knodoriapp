/**
 * Usuária autenticada: leitura do banco no formato AuthUser que o Angular usa.
 */

import type { ProgressoTutorial } from "../../src/app/lib/tutorial";
import { DIAS_TROCA_USERNAME, type AuthUser, type UserRole } from "../../src/app/lib/auth";
import { VERSOES, type DocumentoAceite } from "../../src/app/lib/legal";
import type { PapelComunidade } from "../../src/app/lib/comunidade-types";
import { notificar } from "../comum";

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
  nascimento: string | null;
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
  /** Há convite de equipe esperando este e-mail. */
  tem_convite: number;
}

const aceitou = (doc: DocumentoAceite) =>
  `EXISTS (SELECT 1 FROM aceites a WHERE a.user_id = users.id AND a.documento = '${doc}'
     AND a.versao = '${VERSOES[doc]}')`;

export const COLUNAS_USER =
  "id, email, username, username_trocado_em, nome, role, status, avatar_url, telefone, nascimento, whatsapp_pagamentos_em, faves, wishlist_url, " +
  `onboarding_ok, password_hash, google_sub, email_verificado, ${aceitou("TERMOS")} AS aceitou_termos, ` +
  `${aceitou("GOM")} AS aceitou_gom, ` +
  `(SELECT json_object('vistos', json(t.vistos), 'passo', t.passo) FROM tutoriais t
     WHERE t.user_id = users.id AND t.role = users.role) AS tutorial, ` +
  `EXISTS (SELECT 1 FROM comunidade_membros m
     WHERE m.email = users.email AND m.user_id IS NULL) AS tem_convite`;

/**
 * Uma conta tem um papel só: quem já compra em uma comunidade (?1) perderia o acesso às compras se
 * virasse GOM. Só a administração da plataforma transforma essa conta (admin.ts).
 */
export const JA_E_JOINER = `(EXISTS (SELECT 1 FROM comunidade_joiners WHERE joiner_id = ?1)
  OR EXISTS (SELECT 1 FROM pedidos_mercari WHERE joiner_id = ?1)
  OR EXISTS (SELECT 1 FROM claims WHERE joiner_id = ?1))`;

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

export type ComunidadeJoinerRow = Pick<EquipeRow, "comunidade_id" | "comunidade_nome">;

export interface SessaoUsuaria {
  user: AuthUser;
  needsOnboarding: boolean;
}

export const buscarPorId = (db: D1Database, id: string) =>
  db.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE id = ?`).bind(id).first<UserRow>();

export const buscarPorEmail = (db: D1Database, email: string) =>
  db.prepare(`SELECT ${COLUNAS_USER} FROM users WHERE email = ?`).bind(email).first<UserRow>();

/** Entre as equipes da pessoa, a que ela usou por último. */
const ULTIMA_USADA = `m.ultimo_acesso DESC, m.papel = 'DONA' DESC, m.adicionado_em, m.id`;

/**
 * Comunidade ativa e papel de uma conta da equipe: a escolhida na sessão (?1), se a pessoa ainda
 * faz parte dela; senão, a última usada. `conta` é SQL: "?2" ou uma subconsulta.
 */
export const equipeSql = (conta: string) =>
  `SELECT m.papel, c.id AS comunidade_id, c.nome AS comunidade_nome, c.gom_id
     FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
    WHERE m.user_id = ${conta} AND m.status = 'ATIVO'
    ORDER BY c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1) DESC, ${ULTIMA_USADA}
    LIMIT 1`;

/**
 * Comunidades que a joiner pode abrir: as de que participa e as que deixou com compras ou conversa.
 * O D1 aceita no máximo 5 SELECTs por UNION.
 */
export const comunidadesDaJoiner = (conta: string) =>
  `SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ${conta}
   UNION SELECT comunidade_id FROM pedidos_mercari WHERE joiner_id = ${conta}
   UNION SELECT c.comunidade_id FROM claims k JOIN cegs c ON c.id = k.ceg_id
          WHERE k.joiner_id = ${conta} AND k.status = 'CONFIRMADO'
   UNION SELECT comunidade_id FROM envios WHERE joiner_id = ${conta}
   UNION SELECT comunidade_id FROM conversas WHERE joiner_id = ${conta}`;

/**
 * O mesmo que `equipeSql`, para joiner: a escolhida na sessão (?1); senão, a última usada entre as
 * de que participa; senão, uma que deixou. Roda a cada requisição: o histórico só é lido quando a
 * joiner não participa da candidata.
 */
export const comunidadeJoinerSql = (conta: string) =>
  `SELECT c.id AS comunidade_id, c.nome AS comunidade_nome
     FROM comunidades c
     LEFT JOIN comunidade_joiners p ON p.comunidade_id = c.id AND p.joiner_id = ${conta}
    WHERE (c.id IN (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ${conta})
           OR c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1)
           OR c.id = (SELECT comunidade_id FROM pedidos_mercari WHERE joiner_id = ${conta} LIMIT 1)
           OR c.id = (SELECT g.comunidade_id FROM claims k JOIN cegs g ON g.id = k.ceg_id
                       WHERE k.joiner_id = ${conta} AND k.status = 'CONFIRMADO' LIMIT 1)
           OR c.id = (SELECT comunidade_id FROM envios WHERE joiner_id = ${conta} LIMIT 1)
           OR c.id = (SELECT comunidade_id FROM conversas WHERE joiner_id = ${conta} LIMIT 1))
      AND (p.joiner_id IS NOT NULL OR c.id IN (${comunidadesDaJoiner(conta)}))
    ORDER BY c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1) DESC,
             p.joiner_id IS NOT NULL DESC, p.ultimo_acesso DESC, p.desde, c.id
    LIMIT 1`;

/** Comunidade ativa que veio com a sessão, conforme o role da conta. */
export interface ComunidadeLida {
  equipe: EquipeRow | null;
  joiner: ComunidadeJoinerRow | null;
}

/**
 * Monta o AuthUser (com comunidade e papel, para GOM) a partir da linha de `users`. `lida` é a
 * comunidade que já veio com a sessão; sem ela, a função busca a da sessão `sessaoId`.
 */
export async function montarSessaoUsuaria(
  db: D1Database,
  row: UserRow,
  sessaoId: string | null,
  lida?: ComunidadeLida,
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
    temNascimento: !!row.nascimento,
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
      lida === undefined
        ? await db.prepare(equipeSql("?2")).bind(sessaoId, row.id).first<EquipeRow>()
        : lida.equipe;
    if (equipe) {
      user.gomId = equipe.gom_id;
      user.comunidadeId = equipe.comunidade_id;
      user.comunidadeNome = equipe.comunidade_nome;
      user.papel = equipe.papel;
    }
  } else if (row.role === "JOINER") {
    const ativa =
      lida === undefined
        ? await db
            .prepare(comunidadeJoinerSql("?2"))
            .bind(sessaoId, row.id)
            .first<ComunidadeJoinerRow>()
        : lida.joiner;
    if (ativa) {
      user.comunidadeId = ativa.comunidade_id;
      user.comunidadeNome = ativa.comunidade_nome;
    }
  }

  // Perfil por configurar, conta sem senha (só Google) ou documento sem aceite: falta uma etapa
  return {
    user,
    needsOnboarding: !row.onboarding_ok || !row.password_hash || aceitesPendentes.length > 0,
  };
}

/**
 * Convites de equipe (admin cadastrada em Ajustes › comunidade): vincula a conta a cada comunidade
 * que a convidou e a torna GOM. Só para e-mail VERIFICADO — senão qualquer pessoa poderia criar uma
 * conta com o e-mail convidado e entrar na equipe. Quem já compra como joiner não é vinculada aqui: só
 * a administração da plataforma transforma o perfil (admin.ts), e aí o convite vale.
 */
export async function vincularConvites(db: D1Database, row: UserRow): Promise<boolean> {
  if (!row.tem_convite || !row.email_verificado || row.role === "ADMIN") return false;
  const { results } = await db
    .prepare(
      `SELECT m.id, m.comunidade_id, c.nome FROM comunidade_membros m
         JOIN comunidades c ON c.id = m.comunidade_id
        WHERE m.email = ?2 AND m.user_id IS NULL AND m.status = 'CONVIDADO'
          AND NOT EXISTS (SELECT 1 FROM comunidade_membros j
                           WHERE j.comunidade_id = m.comunidade_id AND j.user_id = ?1)
          AND (?3 = 'GOM' OR NOT ${JA_E_JOINER})`,
    )
    .bind(row.id, row.email, row.role)
    .all<{ id: string; comunidade_id: string; nome: string }>();
  if (!results.length) return false;
  await db.batch([
    ...results.flatMap((m) => [
      db
        .prepare(
          `UPDATE comunidade_membros SET user_id = ?, status = 'ATIVO' WHERE id = ? AND user_id IS NULL`,
        )
        .bind(row.id, m.id),
      notificar(
        db,
        row.id,
        {
          tipo: "MODERACAO",
          titulo: `você entrou na equipe da ${m.nome}`,
          mensagem: "a comunidade já aparece no menu da sua foto.",
          link: "/inicio",
          comunidadeId: m.comunidade_id,
        },
        "GOM",
      ),
    ]),
    db.prepare(`UPDATE users SET role = 'GOM' WHERE id = ?`).bind(row.id),
  ]);
  row.role = "GOM";
  return true;
}

/** Último acesso da pessoa e, na equipe, da comunidade em que ela entra. */
export async function registrarAcesso(db: D1Database, userId: string): Promise<void> {
  const agora = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE users SET ultima_atividade = ? WHERE id = ?`).bind(agora, userId),
    db
      .prepare(
        `UPDATE comunidade_membros SET ultimo_acesso = ? WHERE id =
           (SELECT m.id FROM comunidade_membros m WHERE m.user_id = ? AND m.status = 'ATIVO'
             ORDER BY ${ULTIMA_USADA} LIMIT 1)`,
      )
      .bind(agora, userId),
  ]);
}
