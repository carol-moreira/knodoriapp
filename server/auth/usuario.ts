/**
 * Usuária autenticada: leitura do banco no formato AuthUser que o Angular usa.
 */

import type { ProgressoTutorial } from "../../src/app/lib/tutorial";
import { DIAS_TROCA_USERNAME, type AuthUser, type UserRole } from "../../src/app/lib/auth";
import { VERSOES, dataExclusao, type DocumentoAceite } from "../../src/app/lib/legal";
import type { GrupoPush } from "../../src/app/lib/notificacoes-types";
import type { PapelComunidade } from "../../src/app/lib/comunidade-types";
import { urlDaLogo } from "../comum";

/** Colunas de `users` que a autenticação lê. */
export interface UserRow {
  id: string;
  email: string;
  username: string;
  username_trocado_em: string | null;
  exclusao_pedida_em: string | null;
  nome: string;
  role: UserRole;
  status: "ATIVO" | "SUSPENSO";
  avatar_url: string | null;
  telefone: string | null;
  nascimento: string | null;
  whatsapp_pagamentos_em: string | null;
  faves: string | null;
  wishlist_url: string | null;
  perfil_privado: number;
  telefone_visivel: number;
  /** JSON: grupos de push que a conta desligou. */
  push_desligados: string;
  onboarding_ok: number;
  password_hash: string | null;
  google_sub: string | null;
  email_verificado: number;
  aceitou_termos: number;
  aceitou_gom: number;
  /** JSON { role: progresso } dos tutoriais que já abriram. */
  tutoriais: string;
}

const aceitou = (doc: DocumentoAceite) =>
  `EXISTS (SELECT 1 FROM aceites a WHERE a.user_id = users.id AND a.documento = '${doc}'
     AND a.versao = '${VERSOES[doc]}')`;

export const COLUNAS_USER =
  "id, email, username, username_trocado_em, exclusao_pedida_em, nome, role, status, avatar_url, telefone, nascimento, whatsapp_pagamentos_em, faves, wishlist_url, perfil_privado, telefone_visivel, push_desligados, " +
  `onboarding_ok, password_hash, google_sub, email_verificado, ${aceitou("TERMOS")} AS aceitou_termos, ` +
  `${aceitou("GOM")} AS aceitou_gom, ` +
  `(SELECT json_group_object(t.role, json_object('vistos', json(t.vistos), 'passo', t.passo))
     FROM tutoriais t WHERE t.user_id = users.id) AS tutoriais`;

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
  logo_key: string | null;
  gom_id: string;
  /** É a comunidade escolhida na sessão. */
  escolhida: number | null;
  ultimo_acesso: string | null;
}

export type ComunidadeJoinerRow = Omit<EquipeRow, "papel" | "gom_id"> & {
  /** 0: saiu, mas tem compras ou conversa lá. */
  participa: number;
};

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
 * O papel vem da comunidade em que a pessoa está, não da conta: o mesmo login pode ser joiner em
 * uma e equipe em outra. Admin com compras na própria comunidade abre ela de dois jeitos, e
 * `sessoes.como_joiner` diz em qual está; quem é responsável tem um acesso só. `users.role` só diz se a conta é ADMIN da
 * plataforma e se pode ter equipes (GOM).
 *
 * Melhor candidata entre as equipes da conta: a escolhida na sessão (?1), se a pessoa ainda faz
 * parte dela; senão, a última usada. `conta` é SQL: "?2" ou uma subconsulta.
 */
export const equipeSql = (conta: string) =>
  `SELECT m.papel, c.id AS comunidade_id, c.nome AS comunidade_nome, c.logo_key, c.gom_id, m.ultimo_acesso,
          c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1 AND como_joiner = 0) AS escolhida
     FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
     JOIN users u ON u.id = m.user_id AND u.role = 'GOM'
    WHERE m.user_id = ${conta} AND m.status = 'ATIVO'
    ORDER BY escolhida DESC, ${ULTIMA_USADA}
    LIMIT 1`;

/** Comunidades (SQL) de cuja equipe a conta faz parte. */
export const equipesDaConta = (conta: string) =>
  `SELECT m.comunidade_id FROM comunidade_membros m JOIN users u ON u.id = m.user_id
    WHERE m.user_id = ${conta} AND m.status = 'ATIVO' AND u.role = 'GOM'`;

/**
 * Comunidades que a conta pode abrir como joiner: as de que participa e as que deixou com compras ou
 * conversa. A de que a conta é responsável fica de fora: nela os itens são atrelados pela equipe. O D1 aceita no máximo 5 SELECTs por UNION.
 */
export const comunidadesDaJoiner = (conta: string) =>
  `SELECT comunidade_id FROM (
   SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ${conta}
   UNION SELECT comunidade_id FROM pedidos_mercari WHERE joiner_id = ${conta}
   UNION SELECT c.comunidade_id FROM claims k JOIN cegs c ON c.id = k.ceg_id
          WHERE k.joiner_id = ${conta} AND k.status = 'CONFIRMADO'
   UNION SELECT comunidade_id FROM envios WHERE joiner_id = ${conta}
   UNION SELECT comunidade_id FROM conversas WHERE joiner_id = ${conta})
   WHERE comunidade_id NOT IN (SELECT id FROM comunidades WHERE gom_id = ${conta})`;

/**
 * O mesmo que `equipeSql`, para joiner: a escolhida na sessão (?1); senão, a última usada entre as
 * de que participa; senão, uma que deixou. Roda a cada requisição: o histórico só é lido quando a
 * joiner não participa da candidata.
 */
export const comunidadeJoinerSql = (conta: string) =>
  `SELECT c.id AS comunidade_id, c.nome AS comunidade_nome, c.logo_key, p.ultimo_acesso,
          p.joiner_id IS NOT NULL AS participa,
          c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1) AS escolhida
     FROM comunidades c
     LEFT JOIN comunidade_joiners p ON p.comunidade_id = c.id AND p.joiner_id = ${conta}
    WHERE (c.id IN (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ${conta})
           OR c.id = (SELECT comunidade_id FROM sessoes WHERE id = ?1)
           OR c.id = (SELECT comunidade_id FROM pedidos_mercari WHERE joiner_id = ${conta} LIMIT 1)
           OR c.id = (SELECT g.comunidade_id FROM claims k JOIN cegs g ON g.id = k.ceg_id
                       WHERE k.joiner_id = ${conta} AND k.status = 'CONFIRMADO' LIMIT 1)
           OR c.id = (SELECT comunidade_id FROM envios WHERE joiner_id = ${conta} LIMIT 1)
           OR c.id = (SELECT comunidade_id FROM conversas WHERE joiner_id = ${conta} LIMIT 1))
      AND c.gom_id <> ${conta}
      AND (p.joiner_id IS NOT NULL OR c.id IN (${comunidadesDaJoiner(conta)}))
    ORDER BY escolhida DESC, participa DESC, p.ultimo_acesso DESC, p.desde, c.id
    LIMIT 1`;

/** As candidatas a comunidade ativa: a melhor equipe e a melhor comunidade como joiner. */
export interface ComunidadeLida {
  equipe: EquipeRow | null;
  joiner: ComunidadeJoinerRow | null;
}

/** Fica com uma só: a escolhida na sessão, no jeito escolhido; senão, a usada por último. */
function ativaDe({ equipe, joiner }: ComunidadeLida): ComunidadeLida {
  const soEquipe = { equipe, joiner: null };
  const soJoiner = { equipe: null, joiner };
  if (!equipe) return soJoiner;
  if (!joiner || equipe.escolhida) return soEquipe;
  if (joiner.escolhida) return soJoiner;
  const joinerPorUltimo = (joiner.ultimo_acesso ?? "") > (equipe.ultimo_acesso ?? "");
  return joiner.participa && joinerPorUltimo ? soJoiner : soEquipe;
}

async function lerComunidades(
  db: D1Database,
  sessaoId: string | null,
  userId: string,
): Promise<ComunidadeLida> {
  const [equipes, joiner] = await db.batch([
    db.prepare(equipeSql("?2")).bind(sessaoId, userId),
    db.prepare(comunidadeJoinerSql("?2")).bind(sessaoId, userId),
  ]);
  return {
    equipe: (equipes.results[0] as EquipeRow | undefined) ?? null,
    joiner: (joiner.results[0] as ComunidadeJoinerRow | undefined) ?? null,
  };
}

/**
 * Monta o AuthUser a partir da linha de `users`. O role é o da comunidade ativa. `lida` traz as
 * comunidades que já vieram com a sessão; sem ela, a função busca as da sessão `sessaoId`.
 */
export async function montarSessaoUsuaria(
  db: D1Database,
  row: UserRow,
  sessaoId: string | null,
  lida?: ComunidadeLida,
): Promise<SessaoUsuaria> {
  const liberadoEm = usernameLiberadoEm(row);
  const { equipe, joiner } =
    row.role === "ADMIN"
      ? { equipe: null, joiner: null }
      : ativaDe(lida ?? (await lerComunidades(db, sessaoId, row.id)));
  const role: UserRole = row.role === "ADMIN" ? "ADMIN" : equipe ? "GOM" : "JOINER";
  const tutorial = (JSON.parse(row.tutoriais) as Partial<Record<UserRole, ProgressoTutorial>>)[
    role
  ];
  const ativa = equipe ?? joiner;
  const aceitesPendentes: DocumentoAceite[] = [];
  if (!row.aceitou_termos) aceitesPendentes.push("TERMOS");
  if (role === "GOM" && !row.aceitou_gom) aceitesPendentes.push("GOM");
  const user: AuthUser = {
    id: row.id,
    email: row.email,
    username: row.onboarding_ok ? row.username : "",
    nome: row.nome,
    role,
    temSenha: !!row.password_hash,
    temNascimento: !!row.nascimento,
    aceitesPendentes,
    ...(tutorial ? { tutorial } : {}),
    ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
    ...(row.telefone ? { telefone: row.telefone } : {}),
    ...(row.whatsapp_pagamentos_em ? { whatsappPagamentos: true } : {}),
    ...(row.faves ? { faves: row.faves } : {}),
    ...(row.wishlist_url ? { wishlistUrl: row.wishlist_url } : {}),
    ...(row.perfil_privado ? { perfilPrivado: true } : {}),
    ...(row.telefone_visivel ? { telefoneVisivel: true } : {}),
    pushDesligados: JSON.parse(row.push_desligados) as GrupoPush[],
    ...(liberadoEm ? { usernameLiberadoEm: liberadoEm } : {}),
    ...(row.exclusao_pedida_em ? { exclusaoEm: dataExclusao(row.exclusao_pedida_em) } : {}),
    ...(ativa ? { comunidadeId: ativa.comunidade_id, comunidadeNome: ativa.comunidade_nome } : {}),
    ...(ativa?.logo_key ? { comunidadeLogo: urlDaLogo(ativa.logo_key) } : {}),
    ...(equipe ? { gomId: equipe.gom_id, papel: equipe.papel } : {}),
  };

  // Perfil por configurar, conta sem senha (só Google) ou documento sem aceite: falta uma etapa
  return {
    user,
    needsOnboarding: !row.onboarding_ok || !row.password_hash || aceitesPendentes.length > 0,
  };
}

/**
 * Junto com a primeira equipe de quem já era joiner: marca a comunidade em que a pessoa está como a
 * última usada. Sem isso, a aprovação trocaria a tela dela sozinha.
 */
export const continuarOndeEsta = (db: D1Database, contaId: string): D1PreparedStatement =>
  db
    .prepare(
      `UPDATE comunidade_joiners SET ultimo_acesso = ?1 WHERE joiner_id = ?2
          AND NOT EXISTS (SELECT 1 FROM comunidade_joiners
                           WHERE joiner_id = ?2 AND ultimo_acesso IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM comunidade_membros
                           WHERE user_id = ?2 AND ultimo_acesso IS NOT NULL)`,
    )
    .bind(new Date().toISOString(), contaId);

/** Último acesso da pessoa e, se ela entra em uma equipe, o da comunidade. */
export async function registrarAcesso(db: D1Database, userId: string): Promise<void> {
  const agora = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE users SET ultima_atividade = ? WHERE id = ?`).bind(agora, userId),
    db
      .prepare(
        `UPDATE comunidade_membros SET ultimo_acesso = ? WHERE id =
           (SELECT m.id FROM comunidade_membros m WHERE m.user_id = ? AND m.status = 'ATIVO'
             ORDER BY ${ULTIMA_USADA} LIMIT 1)
           -- Quem estava em uma comunidade como joiner volta para ela
           AND NOT EXISTS (SELECT 1 FROM comunidade_joiners j
                            WHERE j.joiner_id = comunidade_membros.user_id
                              AND j.ultimo_acesso > COALESCE(comunidade_membros.ultimo_acesso, ''))`,
      )
      .bind(agora, userId),
  ]);
}
