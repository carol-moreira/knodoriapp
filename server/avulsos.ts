/**
 * Itens avulsos: itens livres do banco (sem CEG), à venda na vitrine sem rodada agendada.
 *
 * No primeiro claim o item entra na CEG interna de avulsos da comunidade (`cegs.avulsos = 1`), e
 * daí em diante fila, confirmação, pagamento e envio são os mesmos das outras CEGs (claims.ts,
 * itens.ts, envios.ts). Enquanto está lá sem claim ativo (DISPONIVEL), ele conta como livre.
 */

import {
  AVULSO_ENVIA,
  AVULSO_EM_VENDA,
  CEG_ENVIA,
  type AvulsoStatus,
  type CegStatus,
} from "../src/app/lib/ceg-status";
import type { Grupo } from "../src/app/lib/grupos";
import type { Imagem } from "../src/app/lib/imagem-types";
import type { ItemAvulso } from "../src/app/lib/claims-types";
import { novoId } from "./comum";
import { json } from "./http";
import { comunidadeAtiva, rota, type Ctx } from "./rotas";

/** SQL: ids das fotos do item `banco`, em JSON, na ordem em que entraram. */
export const fotosSql = (banco: string) =>
  `(SELECT json_group_array(id) FROM
     (SELECT id FROM item_fotos WHERE banco_id = ${banco} ORDER BY em, rowid))`;

/** Fotos a partir de `fotosSql`; undefined sem nenhuma. */
export function fotosDe(ids: string | null): Imagem[] | undefined {
  const lista = JSON.parse(ids ?? "[]") as string[];
  return lista.length ? lista.map((id) => ({ id, url: `/api/item-fotos/${id}` })) : undefined;
}

/** Grupo gravado em `itens_banco.grupo`. */
export const grupoDe = (json: string | null): Grupo | undefined =>
  json ? (JSON.parse(json) as Grupo) : undefined;

/** Valor sem o desconto, em reais; undefined sem desconto. */
export const valorCheio = (cents: number, cheio: number | null) =>
  cheio && cheio > cents ? cheio / 100 : undefined;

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
                                          valor_cheio_cents, atualizado_por_id, atualizado_em)
         SELECT ?, ?, codigo, id, nome, valor_cents, valor_cheio_cents, atualizado_por_id, atualizado_em FROM itens_banco
          WHERE id = ? AND comunidade_id = ? ${soDaVitrine ? "AND na_vitrine = 1" : ""}`,
      )
      .bind(novoId("it"), cegId, bancoId, comunidadeId),
  ];
};

const lista = (status: readonly (CegStatus | AvulsoStatus)[]) =>
  status.map((s) => `'${s}'`).join(",");

/**
 * SQL: status atual do avulso `b` (com `i` e `c` do vínculo, que podem ser nulos). Disponível e
 * reservado acompanham o claim sem ninguém mexer; pago, o item já está com a GOM, a não ser que ela
 * tenha marcado outra etapa do transporte.
 */
export const ETAPA_AVULSO = `(CASE
  WHEN b.etapa NOT IN (${lista(AVULSO_EM_VENDA)}) OR COALESCE(c.avulsos, 0) = 0 THEN b.etapa
  WHEN i.status = 'CONFIRMADO' AND i.pagamento = 'PAGO' THEN 'CHEGOU_GOM'
  WHEN i.status <> 'DISPONIVEL' THEN 'RESERVADO' ELSE b.etapa END)`;

/** SQL: status que o item leva ao sair de uma CEG que não está aberta (`status`: o dela). */
export const etapaAoSair = (status: string) =>
  `CASE ${status} WHEN 'FECHADA' THEN 'DISPONIVEL' ELSE ${status} END`;

/**
 * Condição SQL: o item `i` da CEG `c` já pode ir para um envio. A CEG interna dos avulsos não tem
 * status próprio: vale o de cada item (`itens_banco.etapa`).
 */
export const PODE_ENVIAR = `(CASE WHEN c.avulsos = 1
  THEN (SELECT ${ETAPA_AVULSO} FROM itens_banco b WHERE b.id = i.banco_id) IN (${lista(AVULSO_ENVIA)})
  ELSE c.status IN (${lista(CEG_ENVIA)}) END)`;

/** Condição SQL: o item `b` (com `i` e `c` do vínculo) está na vitrine como avulso, até ser pago. */
export const APARECE_AVULSO = `b.na_vitrine = 1 AND b.valor_cents > 0 AND b.etapa <> 'FINALIZADA'
   AND (i.id IS NULL OR (c.avulsos = 1
        AND NOT (i.status = 'CONFIRMADO' AND COALESCE(i.pagamento, '') = 'PAGO')))`;

/** Itens do banco na vitrine como avulsos: sem CEG, até alguém pagar por eles. */
export const NA_VITRINE = `FROM itens_banco b
  LEFT JOIN ceg_items i ON i.banco_id = b.id LEFT JOIN cegs c ON c.id = i.ceg_id
 WHERE ${APARECE_AVULSO}`;

/** Reservado pela equipe ou com claim confirmado, aparece na vitrine mas não aceita claim. */
const ACEITA_CLAIM = `(b.etapa <> 'RESERVADO' AND COALESCE(i.status, '') <> 'CONFIRMADO')`;
export const A_VENDA = `${NA_VITRINE} AND ${ACEITA_CLAIM}`;

/**
 * GET /api/vitrine/avulsos: os da comunidade ativa, se a conta participa dela. Só dados do item, o
 * tamanho da fila e o lugar da própria conta: nada de notas, autoria ou outras pessoas.
 */
async function listar({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT b.id, b.comunidade_id, b.codigo, b.nome, b.valor_cents, b.valor_cheio_cents,
              b.categoria, ${fotosSql("b.id")} AS fotos, b.tags, b.grupo, b.grupo_kpop,
              ${ETAPA_AVULSO} AS etapa, ${ACEITA_CLAIM} AS aceita,
              EXISTS (SELECT 1 FROM claims k WHERE k.id = i.claim_id AND k.joiner_id = ?1) AS meu,
              (SELECT COUNT(*) FROM claims k WHERE k.item_id = i.id AND k.status = 'PENDENTE') AS fila,
              (SELECT 1 + (SELECT COUNT(*) FROM claims x WHERE x.item_id = i.id
                              AND x.status = 'PENDENTE' AND x.seq < k.seq)
                 FROM claims k WHERE k.item_id = i.id AND k.joiner_id = ?1
                  AND k.status = 'PENDENTE') AS posicao
         ${NA_VITRINE} AND b.comunidade_id = ?2 AND b.comunidade_id IN
              (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?1)
        ORDER BY aceita DESC, b.criado_em DESC, b.codigo DESC`,
    )
    .bind(user.id, comunidadeAtiva(user))
    .all<{
      id: string;
      comunidade_id: string;
      codigo: string;
      nome: string;
      valor_cents: number;
      valor_cheio_cents: number | null;
      categoria: ItemAvulso["categoria"] | null;
      fotos: string;
      etapa: AvulsoStatus;
      aceita: number;
      meu: number;
      tags: string;
      grupo: string | null;
      grupo_kpop: string | null;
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
      valorCheio: valorCheio(r.valor_cents, r.valor_cheio_cents),
      categoria: r.categoria ?? undefined,
      fotos: fotosDe(r.fotos),
      etapa: r.etapa,
      aceitaClaim: !!r.aceita,
      meu: !!r.meu,
      tags: JSON.parse(r.tags) as string[],
      grupo: grupoDe(r.grupo),
      grupoKpop: r.grupo_kpop ?? undefined,
      naFila: r.fila,
      minhaPosicao: r.posicao ?? undefined,
    })),
  );
}

export const rotasAvulsos = [rota("GET", "/api/vitrine/avulsos", ["JOINER"], listar)];
