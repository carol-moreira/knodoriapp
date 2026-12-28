/** Perfil público, visível para qualquer pessoa logada. */

import type { PerfilPublico } from "../src/app/lib/perfil";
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
}

/** Só as colunas públicas. Conta suspensa ou com cadastro pendente é como se não existisse. */
const SELECT = `SELECT u.id, u.nome, u.username, u.avatar_url, c.imagem AS capa, u.faves,
    u.wishlist_url, u.criado_em
  FROM users u LEFT JOIN perfil_capas c ON c.user_id = u.id
  WHERE u.status = 'ATIVO' AND u.onboarding_ok = 1`;

/** GET /api/perfis/:username (sem o @). Um @ antigo devolve o perfil atual da dona. */
async function ver({ db, user, params }: Ctx) {
  const username = `@${params["username"]}`;
  const row =
    (await db.prepare(`${SELECT} AND u.username = ?`).bind(username).first<PerfilRow>()) ??
    (await db
      .prepare(`${SELECT} AND u.id = (SELECT user_id FROM username_historico WHERE de = ? LIMIT 1)`)
      .bind(username)
      .first<PerfilRow>());
  if (!row) throw naoEncontrado();

  const perfil: PerfilPublico = {
    nome: row.nome,
    username: row.username,
    avatarUrl: row.avatar_url,
    capaUrl: row.capa,
    faves: row.faves,
    wishlistUrl: row.wishlist_url,
    desde: row.criado_em,
    meu: row.id === user.id,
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
