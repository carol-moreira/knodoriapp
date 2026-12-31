/**
 * O que o perfil mostra da pessoa em uma comunidade: os itens dela e as atividades. Tudo sai dos
 * registros, sempre de uma comunidade por vez. Outros joiners veem só os itens, sem valor nem pagamento:
 * as atividades são da própria pessoa e da equipe.
 */

import { idadeDe } from "../src/app/lib/auth";
import { resumoItens } from "../src/app/lib/mensagens-types";
import type { AtividadePerfil, ItemPerfil, PerfilNaComunidade } from "../src/app/lib/perfil";
import { fotosDe, fotosSql } from "./avulsos";
import { COMUNIDADE_DO_COMPROVANTE } from "./comprovantes";

const MAX_ITENS = 300;
const MAX_ATIVIDADES = 60;

/** Recebido por repasse: o claim ou pedido foi de outra pessoa antes. */
const VEIO_DE_REPASSE = (coluna: "ceg_item_id" | "pedido_id", ref: string) =>
  `EXISTS (SELECT 1 FROM repasses x WHERE x.${coluna} = ${ref} AND x.status = 'CONFIRMADO'
            AND x.destinatario_id = ?1)`;

const ITENS_DO_PEDIDO = `(SELECT json_group_object(q.item_key, q.quantidade)
  FROM pedido_mercari_itens q WHERE q.pedido_id = p.id)`;

interface Linha {
  id: string;
  em: string;
  texto: string;
  nota?: number;
}

/** Cada consulta recebe ?1 = pessoa e ?2 = comunidade, e devolve id, em e texto. */
interface Fonte {
  tipo: AtividadePerfil["tipo"];
  sql: string;
  frase: (r: Linha) => string;
}

const item = `'#' || i.codigo || ' ' || i.nome || ' · ' || c.nome`;

const FONTES: Fonte[] = [
  {
    tipo: "ENTRADA",
    sql: `SELECT 'entrada' AS id, desde AS em, '' AS texto FROM comunidade_joiners
           WHERE joiner_id = ?1 AND comunidade_id = ?2`,
    frase: () => "entrou na comunidade",
  },
  {
    tipo: "CLAIM",
    sql: `SELECT k.id, COALESCE(k.decidido_em, k.criado_em) AS em, ${item} AS texto
            FROM ceg_items i JOIN claims k ON k.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
           WHERE k.joiner_id = ?1 AND c.comunidade_id = ?2 AND i.status = 'CONFIRMADO'
             AND i.abandonado = 0 AND NOT ${VEIO_DE_REPASSE("ceg_item_id", "i.id")}`,
    frase: (r) => `garantiu ${r.texto}`,
  },
  {
    tipo: "MERCARI",
    sql: `SELECT p.id, p.data_solicitacao AS em, ${ITENS_DO_PEDIDO} AS texto FROM pedidos_mercari p
           WHERE p.joiner_id = ?1 AND p.comunidade_id = ?2
             AND p.status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO')
             AND NOT ${VEIO_DE_REPASSE("pedido_id", "p.id")}`,
    frase: (r) => `comprou ${daMercari(r.texto)} na Mercari`,
  },
  {
    tipo: "FEEDBACK",
    sql: `SELECT id, em, nota, COALESCE(descricao, 'um envio') AS texto FROM feedbacks
           WHERE por_id = ?1 AND comunidade_id = ?2 AND tipo <> 'EQUIPE' AND oculto_em IS NULL`,
    frase: (r) => `avaliou ${r.texto} com ${r.nota} ${r.nota === 1 ? "estrela" : "estrelas"}`,
  },
  {
    tipo: "CLAIM",
    sql: `SELECT k.id, k.criado_em AS em, ${item} AS texto
            FROM claims k JOIN ceg_items i ON i.id = k.item_id JOIN cegs c ON c.id = k.ceg_id
           WHERE k.joiner_id = ?1 AND c.comunidade_id = ?2 AND k.status = 'PENDENTE'`,
    frase: (r) => `deu claim em ${r.texto} e espera a confirmação`,
  },
  {
    tipo: "MERCARI",
    sql: `SELECT p.id, p.data_solicitacao AS em, ${ITENS_DO_PEDIDO} AS texto FROM pedidos_mercari p
           WHERE p.joiner_id = ?1 AND p.comunidade_id = ?2
             AND p.status IN ('PENDENTE','AGUARDANDO_PAGAMENTO')`,
    frase: (r) => `pediu ${daMercari(r.texto)} na Mercari, ainda sem pagamento`,
  },
  {
    // Um comprovante de vários itens tem uma linha por item, todas com a mesma data
    tipo: "PAGAMENTO",
    sql: `SELECT MIN(k.id) AS id, k.em, COUNT(*) AS texto FROM comprovantes k
           WHERE k.por_id = ?1 AND k.joiner_id = ?1 AND ${COMUNIDADE_DO_COMPROVANTE} = ?2
           GROUP BY k.em`,
    frase: (r) =>
      Number(r.texto) > 1
        ? `enviou um comprovante de ${r.texto} itens`
        : "enviou um comprovante de pagamento",
  },
  {
    tipo: "REPASSE",
    sql: `SELECT r.id, r.data_solicitacao AS em,
                 r.item_descricao || ' para ' || u.username || CASE r.status
                   WHEN 'PENDENTE' THEN ' (em análise)' WHEN 'RECUSADO' THEN ' (recusado)'
                   WHEN 'CANCELADO' THEN ' (cancelado)' ELSE '' END AS texto
            FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users u ON u.id = r.destinatario_id
           WHERE r.remetente_id = ?1 AND c.comunidade_id = ?2`,
    frase: (r) => `pediu o repasse de ${r.texto}`,
  },
  {
    tipo: "REPASSE",
    sql: `SELECT r.id || '-destino' AS id, r.decidido_em AS em,
                 r.item_descricao || ', de ' || u.username AS texto
            FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users u ON u.id = r.remetente_id
           WHERE r.destinatario_id = ?1 AND c.comunidade_id = ?2 AND r.status = 'CONFIRMADO'`,
    frase: (r) => `recebeu por repasse ${r.texto}`,
  },
  {
    tipo: "ENVIO",
    sql: `SELECT e.id, e.criado_em AS em,
                 (SELECT COUNT(*) FROM envio_itens i WHERE i.envio_id = e.id) AS texto
            FROM envios e WHERE e.joiner_id = ?1 AND e.comunidade_id = ?2`,
    frase: (r) => `pediu o envio de ${r.texto} ${Number(r.texto) === 1 ? "item" : "itens"}`,
  },
  {
    tipo: "ENVIO",
    sql: `SELECT e.id || '-entregue' AS id, MAX(v.em) AS em, '' AS texto
            FROM envio_eventos v JOIN envios e ON e.id = v.envio_id
           WHERE e.joiner_id = ?1 AND e.comunidade_id = ?2 AND v.status = 'ENTREGUE'
           GROUP BY e.id`,
    frase: () => "recebeu um envio",
  },
];

const daMercari = (json: string) =>
  resumoItens(JSON.parse(json) as Record<string, number>) || "um item";

interface ItemRow {
  id: string;
  origem: "MERCARI" | "CLAIM";
  descricao: string;
  ceg: string | null;
  valor_cents: number;
  pago: number;
  data: string;
  fotos: string;
}

export interface Visao {
  /** Itens e atividades com valor, pagamento e o que ainda está em andamento. */
  completa: boolean;
  /** A sessão tem acesso às fotos dos itens desta pessoa. */
  fotos: boolean;
  /** Contato e idade: só para a equipe. */
  contato: boolean;
  /** O que a pessoa, sendo da equipe, pôs no próprio nome: joiners não veem. */
  itensDaEquipe: boolean;
}

export async function perfilNaComunidade(
  db: D1Database,
  pessoaId: string,
  comunidade: { id: string; nome: string },
  visao: Visao,
): Promise<PerfilNaComunidade> {
  const fontes = visao.completa ? FONTES : [];
  // Um pedido Mercari só conta como item da pessoa, para os outros, depois de pago
  const visiveis = [
    visao.completa ? "" : "AND (v.origem = 'CLAIM' OR v.pago)",
    visao.itensDaEquipe
      ? ""
      : `AND NOT (v.origem = 'CLAIM' AND EXISTS (SELECT 1 FROM ceg_items x
           JOIN claims k ON k.id = x.claim_id WHERE x.id = v.id AND k.da_equipe = 1))`,
  ].join(" ");
  const [itens, totais, contato, ...listas] = await db.batch([
    db
      .prepare(
        `SELECT v.id, v.origem, v.valor_cents, v.pago, v.data, c.nome AS ceg, 
                CASE v.origem WHEN 'CLAIM' THEN '#' || i.codigo || ' ' || i.nome
                  ELSE ${ITENS_DO_PEDIDO} END AS descricao,
                ${fotosSql("i.banco_id")} AS fotos
           FROM vw_compras v
           LEFT JOIN cegs c ON c.id = v.ceg_id
           LEFT JOIN ceg_items i ON v.origem = 'CLAIM' AND i.id = v.id
           LEFT JOIN pedidos_mercari p ON v.origem = 'MERCARI' AND p.id = v.id
          WHERE v.joiner_id = ?1 AND v.comunidade_id = ?2 ${visiveis}
          ORDER BY v.data DESC, v.id LIMIT ${MAX_ITENS}`,
      )
      .bind(pessoaId, comunidade.id),
    db
      .prepare(
        `SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN v.pago THEN v.valor_cents END), 0) AS pago
           FROM vw_compras v WHERE v.joiner_id = ?1 AND v.comunidade_id = ?2 ${visiveis}`,
      )
      .bind(pessoaId, comunidade.id),
    db.prepare(`SELECT telefone, nascimento FROM users WHERE id = ?`).bind(pessoaId),
    ...fontes.map((f) =>
      db.prepare(`${f.sql} ORDER BY em DESC LIMIT ${MAX_ATIVIDADES}`).bind(pessoaId, comunidade.id),
    ),
  ]);

  const { total, pago } = totais.results[0] as { total: number; pago: number };
  const { telefone, nascimento } = contato.results[0] as {
    telefone: string | null;
    nascimento: string | null;
  };
  const atividades = listas
    .flatMap((l, n) =>
      (l.results as Linha[]).map((r): AtividadePerfil => ({
        id: `${fontes[n].tipo}-${r.id}`,
        tipo: fontes[n].tipo,
        texto: fontes[n].frase(r),
        em: r.em,
      })),
    )
    .sort((a, b) => b.em.localeCompare(a.em))
    .slice(0, MAX_ATIVIDADES);

  return {
    id: comunidade.id,
    nome: comunidade.nome,
    completo: visao.completa,
    totalItens: total,
    itens: (itens.results as ItemRow[]).map((r): ItemPerfil => ({
      id: r.id,
      descricao: r.origem === "MERCARI" ? daMercari(r.descricao) : r.descricao,
      origem: r.origem === "MERCARI" ? "Mercari" : (r.ceg ?? ""),
      ...(visao.fotos ? { fotos: fotosDe(r.fotos) } : {}),
      ...(visao.completa ? { valorCents: r.valor_cents, pago: !!r.pago, data: r.data } : {}),
    })),
    ...(visao.completa ? { atividades, totalPagoCents: pago } : {}),
    ...(visao.contato ? { contato: { telefone, idade: idadeDe(nascimento) } } : {}),
  };
}
