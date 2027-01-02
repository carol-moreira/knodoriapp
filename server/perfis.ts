/**
 * Perfil de uma pessoa. Quem está logado vê o perfil público; se ele é privado, só nome, @, foto e
 * capa. O perfil, o telefone e os anúncios são os mesmos na plataforma inteira; itens e atividades são os
 * da comunidade aberta, para quem participa dela com a pessoa; no próprio perfil, os de todas em que
 * a pessoa está. A própria pessoa e a equipe da comunidade veem tudo, mesmo com o perfil privado.
 */

import type { PerfilPublico } from "../src/app/lib/perfil";
import { anunciosVisiveis } from "./anuncios";
import { comunidadesDaJoiner, equipesDaConta } from "./auth/usuario";
import { perfilNaComunidade } from "./perfil-comunidade";
import { json, naoEncontrado } from "./http";
import { TODAS, rota, type Ctx } from "./rotas";

interface PerfilRow {
  id: string;
  nome: string;
  username: string;
  avatar_url: string | null;
  capa: string | null;
  faves: string | null;
  wishlist_url: string | null;
  criado_em: string;
  perfil_privado: number;
  /** Só se a pessoa deixou visível. */
  telefone: string | null;
}

interface Relacao {
  nome: string;
  /** Quem olha é da equipe, mesmo com a comunidade aberta como joiner. */
  equipe: number;
  participo: number;
  /** A pessoa do perfil é joiner na comunidade. */
  joiner: number;
  /** A pessoa do perfil é da equipe. */
  da_equipe: number;
}

/** Só as colunas públicas. Conta suspensa ou com cadastro pendente é como se não existisse. */
const SELECT = `SELECT u.id, u.nome, u.username, u.avatar_url, c.imagem AS capa, u.faves,
    u.wishlist_url, u.criado_em, u.perfil_privado,
    CASE u.telefone_visivel WHEN 1 THEN u.telefone END AS telefone
  FROM users u LEFT JOIN perfil_capas c ON c.user_id = u.id
  WHERE u.status = 'ATIVO' AND u.onboarding_ok = 1`;

/** O que liga as duas contas na comunidade aberta; null sem comunidade. */
async function relacao({ db, user }: Ctx, pessoaId: string): Promise<Relacao | null> {
  if (!user.comunidadeId) return null;
  return db
    .prepare(
      `SELECT c.nome, c.id IN (${equipesDaConta("?1")}) AS equipe,
              c.id IN (${equipesDaConta("?2")}) AS da_equipe,
              EXISTS (SELECT 1 FROM comunidade_joiners
                       WHERE comunidade_id = c.id AND joiner_id = ?1) AS participo,
              EXISTS (SELECT 1 FROM comunidade_joiners
                       WHERE comunidade_id = c.id AND joiner_id = ?2) AS joiner
         FROM comunidades c WHERE c.id = ?3`,
    )
    .bind(user.id, pessoaId, user.comunidadeId)
    .first<Relacao>();
}

/** Todas em que a conta está, como equipe ou joiner: a aberta, as de que é responsável e as outras. */
async function minhasComunidades({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.nome FROM comunidades c
        WHERE c.id IN (${equipesDaConta("?1")}) OR c.id IN (${comunidadesDaJoiner("?1")})
        ORDER BY c.id = ?2 DESC, c.gom_id = ?1 DESC, c.nome COLLATE NOCASE, c.id`,
    )
    .bind(user.id, user.comunidadeId ?? "")
    .all<{ id: string; nome: string }>();
  return results;
}

/** GET /api/perfis/:username (sem o @). Um @ antigo devolve o perfil atual da dona. */
async function ver(ctx: Ctx) {
  const { db, user, params } = ctx;
  const username = `@${params["username"]}`;
  const row =
    (await db.prepare(`${SELECT} AND u.username = ?`).bind(username).first<PerfilRow>()) ??
    (await db
      .prepare(`${SELECT} AND u.id = (SELECT user_id FROM username_historico WHERE de = ? LIMIT 1)`)
      .bind(username)
      .first<PerfilRow>());
  if (!row) throw naoEncontrado();

  const meu = row.id === user.id;
  const r = meu ? null : await relacao(ctx, row.id);
  const daEquipe = !!r?.equipe && !!r.joiner;
  const privado = !!row.perfil_privado;
  const completa = meu || daEquipe;
  const restrito = privado && !completa;
  const juntas = !!r && (r.equipe || r.participo) && (r.joiner || r.da_equipe);
  const mostrar = meu
    ? await minhasComunidades(ctx)
    : r && user.comunidadeId && juntas && !restrito
      ? [{ id: user.comunidadeId, nome: r.nome }]
      : [];
  const comunidades = await Promise.all(
    mostrar.map((c) =>
      perfilNaComunidade(db, row.id, c, {
        completa,
        fotos: meu || (daEquipe && user.role === "GOM"),
        contato: daEquipe,
        itensDaEquipe: meu || !!r?.equipe,
      }),
    ),
  );

  const perfil: PerfilPublico = {
    nome: row.nome,
    username: row.username,
    avatarUrl: row.avatar_url,
    capaUrl: row.capa,
    faves: restrito ? null : row.faves,
    wishlistUrl: restrito ? null : row.wishlist_url,
    desde: row.criado_em,
    meu,
    privado,
    restrito,
    // A equipe já recebe o telefone em `contato`
    ...(row.telefone && !restrito && !daEquipe ? { telefone: row.telefone } : {}),
    anuncios: restrito ? [] : await anunciosVisiveis(db, user, row.id),
    comunidades,
  };
  return json(perfil);
}

/** GET /api/avatares/:id — foto enviada, usada nas listas (ver avatarSql em comum.ts). */
async function avatar({ db, params }: Ctx) {
  const row = await db
    .prepare(`SELECT avatar_url FROM users WHERE id = ?`)
    .bind(params["id"])
    .first<{ avatar_url: string | null }>();
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(row?.avatar_url ?? "");
  if (!m) throw naoEncontrado();
  return new Response(
    Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)),
    {
      headers: {
        "content-type": m[1],
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
      },
    },
  );
}

export const rotasPerfis = [
  rota("GET", "/api/perfis/:username", TODAS, ver),
  rota("GET", "/api/avatares/:id", TODAS, avatar),
];
