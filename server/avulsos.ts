/**
 * Itens avulsos: itens livres do banco (sem CEG), à venda na vitrine sem rodada agendada.
 *
 * No primeiro claim o item entra na CEG interna de avulsos da comunidade (`cegs.avulsos = 1`), e
 * daí em diante fila, confirmação, pagamento e envio são os mesmos das outras CEGs (claims.ts,
 * itens.ts, envios.ts). Enquanto está lá sem claim ativo (DISPONIVEL), ele conta como livre.
 */

import {
  AVULSO_ENVIA,
  AVULSO_FORA_DA_VENDA,
  CEG_ENVIA,
  type CegStatus,
} from "../src/app/lib/ceg-status";
import type { ItemAvulso } from "../src/app/lib/claims-types";
import { novoId } from "./comum";
import { json } from "./http";
import { comunidadeAtiva, rota, type Ctx } from "./rotas";

/** `v` muda junto com a foto, para o navegador não mostrar a antiga. */
export const urlDaFoto = (bancoId: string, chave: string | null) =>
  chave ? `/api/banco-itens/${encodeURIComponent(bancoId)}/foto?v=${chave.slice(-8)}` : undefined;

export const cegDeAvulsos = (comunidadeId: string) => `ceg_avulsos_${comunidadeId}`;

/** Condição SQL: o item `banco` está com claim ativo (ou já vendido) na CEG de avulsos. */
export const avulsoComClaim = (banco: string) =>
  `EXISTS (SELECT 1 FROM ceg_items ai JOIN cegs ac ON ac.id = ai.ceg_id
            WHERE ai.banco_id = ${banco} AND ac.avulsos = 1 AND ai.status <> 'DISPONIVEL')`;

/** Tira da CEG de avulsos os itens sem claim ativo (`ids`: JSON com ids do banco). */
export const soltarAvulsos = (db: D1Database, ids: string[]) =>
  db
    .prepare(
      `DELETE FROM ceg_items WHERE status = 'DISPONIVEL'
          AND banco_id IN (SELECT value FROM json_each(?))
          AND ceg_id IN (SELECT id FROM cegs WHERE avulsos = 1)`,
    )
    .bind(JSON.stringify(ids));

/** Põe o item livre na CEG de avulsos, se ainda não está: o índice de banco_id impede repetir. */
export const abrirAvulso = (
  db: D1Database,
  comunidadeId: string,
  bancoId: string,
  soDaVitrine = true,
): D1PreparedStatement[] => {
  const cegId = cegDeAvulsos(comunidadeId);
  return [
    db
      .prepare(
        `INSERT OR IGNORE INTO cegs (id, codigo, comunidade_id, nome, origem, moeda, status, avulsos)
         VALUES (?, 'AVULSOS', ?, 'itens avulsos', 'NACIONAL', 'BRL', 'ENVIOS', 1)`,
      )
      .bind(cegId, comunidadeId),
    db
      .prepare(
        `INSERT OR IGNORE INTO ceg_items (id, ceg_id, codigo, banco_id, nome, valor_cents,
                                          atualizado_por_id, atualizado_em)
         SELECT ?, ?, codigo, id, nome, valor_cents, atualizado_por_id, atualizado_em FROM itens_banco
          WHERE id = ? AND comunidade_id = ? ${soDaVitrine ? "AND na_vitrine = 1" : ""}`,
      )
      .bind(novoId("it"), cegId, bancoId, comunidadeId),
  ];
};

const lista = (status: readonly CegStatus[]) => status.map((s) => `'${s}'`).join(",");

/**
 * Condição SQL: o item `i` da CEG `c` já pode ir para um envio. A CEG interna dos avulsos não tem
 * status próprio: vale o de cada item (`itens_banco.etapa`).
 */
export const PODE_ENVIAR = `(CASE WHEN c.avulsos = 1
  THEN (SELECT etapa FROM itens_banco WHERE id = i.banco_id) IN (${lista(AVULSO_ENVIA)})
  ELSE c.status IN (${lista(CEG_ENVIA)}) END)`;

/** Itens do banco à venda como avulsos: visíveis, sem CEG e sem claim confirmado. */
export const A_VENDA = `FROM itens_banco b
  LEFT JOIN ceg_items i ON i.banco_id = b.id LEFT JOIN cegs c ON c.id = i.ceg_id
 WHERE b.na_vitrine = 1 AND b.valor_cents > 0 AND b.etapa NOT IN (${lista(AVULSO_FORA_DA_VENDA)})
   AND (i.id IS NULL OR (c.avulsos = 1 AND i.status <> 'CONFIRMADO'))`;

/**
 * GET /api/vitrine/avulsos: os da comunidade ativa, se a conta participa dela. Só dados do item, o
 * tamanho da fila e o lugar da própria conta: nada de notas, autoria ou outras pessoas.
 */
async function listar({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.comunidade_id, b.codigo, b.nome, b.valor_cents, b.categoria, b.foto_key, b.etapa, b.tags,
              (SELECT COUNT(*) FROM claims k WHERE k.item_id = i.id AND k.status = 'PENDENTE') AS fila,
              (SELECT 1 + (SELECT COUNT(*) FROM claims x WHERE x.item_id = i.id
                              AND x.status = 'PENDENTE' AND x.seq < k.seq)
                 FROM claims k WHERE k.item_id = i.id AND k.joiner_id = ?1
                  AND k.status = 'PENDENTE') AS posicao
         ${A_VENDA} AND b.comunidade_id = ?2 AND b.comunidade_id IN
              (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?1)
        ORDER BY b.criado_em DESC, b.codigo DESC`,
    )
    .bind(user.id, comunidadeAtiva(user))
    .all<{
      id: string;
      comunidade_id: string;
      codigo: string;
      nome: string;
      valor_cents: number;
      categoria: ItemAvulso["categoria"] | null;
      foto_key: string | null;
      etapa: CegStatus;
      tags: string;
      fila: number;
      posicao: number | null;
    }>();
  return json(
    results.map((r): ItemAvulso => ({
      id: r.id,
      comunidadeId: r.comunidade_id,
      codigo: r.codigo,
      nome: r.nome,
      valor: r.valor_cents / 100,
      categoria: r.categoria ?? undefined,
      foto: urlDaFoto(r.id, r.foto_key),
      etapa: r.etapa,
      tags: JSON.parse(r.tags) as string[],
      naFila: r.fila,
      minhaPosicao: r.posicao ?? undefined,
    })),
  );
}

export const rotasAvulsos = [rota("GET", "/api/vitrine/avulsos", ["JOINER"], listar)];
