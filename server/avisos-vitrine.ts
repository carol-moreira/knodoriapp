/**
 * Avisos da vitrine para joiners da comunidade: item que passa a aparecer (`VITRINE_NOVO`) e item que
 * ganha desconto, ou um maior (`VITRINE_SALE`).
 *
 * Toda ação que pode pôr itens na vitrine guarda antes o que já aparecia e deixa o comando do aviso
 * por último na própria transação: o que mudou é visto pelo banco, depois das escritas, e vira no
 * máximo um aviso por pessoa.
 */

import type { AuthUser } from "../src/app/lib/auth";
import { GRUPO_DO_TIPO } from "../src/app/lib/notificacoes-types";
import { APARECE_AVULSO } from "./avulsos";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao } from "./rotas";

/** Quantos nomes entram na mensagem; os outros viram "e mais N". */
const MAX_NOMES = 3;

/** Trocados pelo banco, que é quem sabe o que mudou. */
const ITENS = "\u0001";
const DESCONTO = "\u0002";

/**
 * SQL: itens de ?1 (JSON com ids do banco) que joiners veem agora, como avulsos ou em uma CEG aberta,
 * com o desconto em % (o mesmo arredondamento de `descontoDe`) no preço que vale ali.
 */
const NA_TELA = `SELECT x.id, x.ordem, x.nome, x.com_dono,
    CASE WHEN x.cheio > x.valor
      THEN min(99, max(1, CAST(round((1 - 1.0 * x.valor / x.cheio) * 100) AS INTEGER))) ELSE 0 END AS pct
  FROM (SELECT b.id, e.key AS ordem, b.nome, COALESCE(i.status, '') = 'CONFIRMADO' AS com_dono,
               CASE WHEN c.avulsos = 0 THEN i.valor_cents ELSE b.valor_cents END AS valor,
               CASE WHEN c.avulsos = 0 THEN i.valor_cheio_cents ELSE b.valor_cheio_cents END AS cheio
          FROM json_each(?1) e JOIN itens_banco b ON b.id = e.value
          LEFT JOIN ceg_items i ON i.banco_id = b.id LEFT JOIN cegs c ON c.id = i.ceg_id
         WHERE (c.avulsos = 0 AND c.tipo = 'CEG' AND c.status = 'ABERTA') OR (${APARECE_AVULSO})) x`;

/**
 * Chame antes de gravar, com os ids do banco que a ação toca. Devolve o comando do aviso, para o fim da
 * transação; sem nada novo, ele não grava nada. `novos`: os itens nascem na própria ação.
 */
export async function avisoDaVitrine(
  db: D1Database,
  user: AuthUser,
  ids: string[],
  { novos = false } = {},
): Promise<D1PreparedStatement[]> {
  if (ids.length === 0) return [];
  const lista = JSON.stringify(ids);
  const [montar, antes] = await Promise.all([
    mensagensDaEquipe(db, user),
    novos
      ? "{}"
      : db
          .prepare(`SELECT json_group_object(id, pct) AS antes FROM (${NA_TELA})`)
          .bind(lista)
          .first<{ antes: string }>()
          .then((r) => r?.antes ?? "{}"),
  ]);
  const comando = db
    .prepare(
      `WITH antes AS MATERIALIZED (SELECT key AS id, value AS pct FROM json_each(?2)),
       mudou AS MATERIALIZED (
         SELECT t.nome, t.pct, a.id IS NULL AS novo, row_number() OVER (ORDER BY t.ordem) AS n
           FROM (${NA_TELA}) t LEFT JOIN antes a ON a.id = t.id
          WHERE NOT t.com_dono AND (a.id IS NULL OR t.pct > a.pct)),
       r AS MATERIALIZED (
         SELECT COUNT(*) AS total, SUM(novo AND pct = 0) AS sem_desconto, SUM(pct > 0) AS em_sale,
                CASE WHEN MIN(pct) < MAX(pct) THEN 'até ' ELSE '' END || MAX(pct) || '%' AS desconto,
                (SELECT group_concat(nome, ', ') FROM (SELECT nome FROM mudou
                   WHERE n <= ${MAX_NOMES} ORDER BY n))
                || CASE WHEN COUNT(*) > ${MAX_NOMES} THEN ' e mais ' || (COUNT(*) - ${MAX_NOMES}) ELSE '' END AS nomes
           FROM mudou)
       INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
       SELECT 'ntf_' || lower(hex(randomblob(16))), j.joiner_id, 'JOINER',
              -- Com as duas novidades na mesma ação, quem desligou a vitrine ainda recebe a promoção
              CASE WHEN r.sem_desconto = 0 OR (r.em_sale > 0 AND EXISTS (SELECT 1 FROM users u,
                          json_each(u.push_desligados) d WHERE u.id = j.joiner_id AND d.value = ?7))
                THEN 'VITRINE_SALE' ELSE 'VITRINE_NOVO' END,
              CASE WHEN r.sem_desconto = 0
                THEN CASE r.total WHEN 1 THEN 'item em SALE' ELSE r.total || ' itens em SALE' END
                ELSE CASE r.total WHEN 1 THEN 'item novo na vitrine'
                       ELSE r.total || ' itens novos na vitrine' END
                     || CASE WHEN r.em_sale > 0 THEN ', ' || r.em_sale || ' em SALE' ELSE '' END END,
              replace(replace(CASE WHEN r.sem_desconto = 0 THEN ?6 ELSE ?5 END,
                              '${DESCONTO}', r.desconto), '${ITENS}', r.nomes),
              '/vitrine', j.comunidade_id
         FROM r JOIN comunidade_joiners j JOIN comunidades m ON m.id = j.comunidade_id
        WHERE r.total > 0 AND j.comunidade_id = ?3 AND j.joiner_id NOT IN (?4, m.gom_id)`,
    )
    .bind(
      lista,
      antes,
      comunidadeDaSessao(user),
      user.id,
      montar("vitrine_novos", { itens: ITENS }),
      montar("vitrine_sale", { itens: ITENS, desconto: DESCONTO }),
      GRUPO_DO_TIPO.VITRINE_NOVO,
    );
  return [comando];
}
