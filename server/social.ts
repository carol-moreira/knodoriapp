/**
 * Tela social do dori.club: as pessoas da plataforma inteira, sem relação com comunidade. Só o que já
 * é público no perfil. Ficam de fora quem tem o perfil privado e a administração da plataforma.
 */

import { MAX_BUSCA_SOCIAL, type PaginaSocial } from "../src/app/lib/club";
import { semAcento } from "../src/app/lib/tags";
import { A_VENDA_NO_SHOP } from "./anuncios";
import { avatarSql } from "./comum";
import { json } from "./http";
import { TODAS, rota, type Ctx } from "./rotas";

const POR_PAGINA = 30;

/** SQL: o texto sem acento e em minúsculas. O lower() do SQLite só conhece as letras sem acento. */
const semAcentoSql = (coluna: string): string =>
  [..."áàâãäéèêëíìîïóòôõöúùûüçñ"].reduce(
    (sql, letra) =>
      `replace(replace(${sql}, '${letra}', '${semAcento(letra)}'), '${letra.toUpperCase()}', '${semAcento(letra)}')`,
    `lower(${coluna})`,
  );

/** GET /api/social?busca=&pagina= */
async function listar({ db, user, url }: Ctx) {
  const busca = (url.searchParams.get("busca") ?? "").slice(0, MAX_BUSCA_SOCIAL);
  const palavras = semAcento(busca).split(/\s+/).filter(Boolean);
  const pagina = Math.min(
    Math.max(Number.parseInt(url.searchParams.get("pagina") ?? "0") || 0, 0),
    1000,
  );
  const { results } = await db
    .prepare(
      `SELECT u.nome, u.username, ${avatarSql("u")} AS avatar, u.faves,
              (SELECT COUNT(*) FROM anuncios a WHERE a.autor_id = u.id AND ${A_VENDA_NO_SHOP}) AS a_venda
         FROM (SELECT *, ${semAcentoSql("nome || ' ' || username || ' ' || COALESCE(faves, '')")} AS texto
                 FROM users WHERE status = 'ATIVO' AND onboarding_ok = 1 AND perfil_privado = 0
                              AND role <> 'ADMIN' AND id <> ?1) u
        WHERE NOT EXISTS (SELECT 1 FROM json_each(?2) p WHERE instr(u.texto, p.value) = 0)
        ORDER BY lower(u.nome), u.id LIMIT ${POR_PAGINA + 1} OFFSET ?3`,
    )
    .bind(user.id, JSON.stringify(palavras), pagina * POR_PAGINA)
    .all<{
      nome: string;
      username: string;
      avatar: string | null;
      faves: string | null;
      a_venda: number;
    }>();
  const resposta: PaginaSocial = {
    pessoas: results.slice(0, POR_PAGINA).map((r) => ({
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar,
      faves: r.faves,
      aVenda: r.a_venda,
    })),
    temMais: results.length > POR_PAGINA,
  };
  return json(resposta);
}

export const rotasSocial = [rota("GET", "/api/social", TODAS, listar)];
