import type { IconeNome } from "../shared/icone-solido/icones.gerado";

/**
 * Tipos canônicos da visão GOM.
 * Usados pelos 4 componentes do painel e derivados direto do que a API retornará.
 * Toda query deve filtrar por gomId — o escopo é sempre o da GOM logada.
 */

import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";

// ---------------------------------------------------------------------------
// Solicitação Mercari (perspectiva da GOM)
// ---------------------------------------------------------------------------

/**
 * Etapas de um pedido Mercari, na ordem do fluxo:
 *  fila → pagamento → GOM compra com a proxy → compra confirmada (proof) → warehouse
 *  → caixa fechada (fretes/taxas cobrados) → caixa chegou na GOM → envio nacional liberado.
 * As 3 últimas são controladas pela caixa (CEG "caixa mercari N"), não pedido a pedido.
 */
export type MercariStatus =
  | "PENDENTE"
  | "AGUARDANDO_PAGAMENTO"
  | "PAGO"
  | "PEDIDO_FEITO"
  | "COMPRADO"
  | "NA_WAREHOUSE"
  | "CAIXA_FECHADA"
  | "CHEGOU_GOM"
  | "ENVIO_LIBERADO";

export const MERCARI_ETAPAS: MercariStatus[] = [
  "PENDENTE",
  "AGUARDANDO_PAGAMENTO",
  "PAGO",
  "PEDIDO_FEITO",
  "COMPRADO",
  "NA_WAREHOUSE",
  "CAIXA_FECHADA",
  "CHEGOU_GOM",
  "ENVIO_LIBERADO",
];

/** Etapas alteradas pedido a pedido (as demais vêm das ações da caixa). */
export const MERCARI_ETAPAS_PEDIDO: MercariStatus[] = MERCARI_ETAPAS.slice(0, 6);

export const MERCARI_STATUS_META: Record<MercariStatus, { label: string; badge: string }> = {
  PENDENTE: { label: "na fila", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  AGUARDANDO_PAGAMENTO: {
    label: "aguard. pgto",
    badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200",
  },
  PAGO: { label: "pago", badge: "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200" },
  PEDIDO_FEITO: {
    label: "pedido feito",
    badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  },
  COMPRADO: {
    label: "compra confirmada",
    badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200",
  },
  NA_WAREHOUSE: {
    label: "na warehouse",
    badge: "bg-teal-50 text-teal-700 ring-1 ring-teal-200",
  },
  CAIXA_FECHADA: {
    label: "caixa fechada",
    badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200",
  },
  CHEGOU_GOM: {
    label: "chegou na comunidade",
    badge: "bg-orange-50 text-orange-700 ring-1 ring-orange-200",
  },
  ENVIO_LIBERADO: {
    label: "envio liberado",
    badge: "bg-primary/10 text-primary ring-1 ring-primary/30",
  },
};

/** Posição da etapa no fluxo (para comparações "já passou de…"). */
export function etapaMercari(status: MercariStatus): number {
  return MERCARI_ETAPAS.indexOf(status);
}

export interface SolicitacaoGOM {
  id: string;
  joinerId: string;
  joinerNome: string;
  joinerUsername: string;
  /** @ da dona da comunidade do pedido. */
  gomUsername?: string;
  comunidadeId?: string;
  linkMercari: string;
  itens: Record<string, number>;
  valorJpy: number;
  valorBrl: number;
  formaPagamento: "pix" | "cartao";
  parcelas: number;
  status: MercariStatus;
  dataSolicitacao: string;
  rastreio?: string;
  /** Caixa mercari (CEG) para a qual o pedido foi direcionado ao confirmar a compra. */
  cegId?: string;
  cegNome?: string;
  /** Imagens de proof da compra anexadas pela GOM. */
  proofs?: string[];
  /** Comprovantes do pagamento do item (da joiner ou anexados pela GOM ao marcar "pago"). */
  comprovantes?: Comprovante[];
  /** Última alteração (etapa, compra confirmada, caixa…) e quem fez. */
  atualizadoPor?: Autoria;
}

// ---------------------------------------------------------------------------
// Resumo por Joiner (para Gestão de Joiners)
// ---------------------------------------------------------------------------

export type StatusConta = "EM_DIA" | "PENDENTE" | "INADIMPLENTE";

export interface JoinerResumo {
  id: string;
  nome: string;
  username: string;
  avatarUrl?: string;
  /** WhatsApp da joiner, com DDD (usado nas cobranças). */
  telefone?: string;
  /** Vazia em contas antigas, até o próximo aceite dos termos. */
  idade?: number;
  /** Também é da equipe desta comunidade (responsável ou admin). */
  daEquipe: boolean;
  pedidosTotais: number;
  pedidosAtivos: number;
  valorTotalComprado: number;
  fretesPendentes: number;
  valorFretesPendentes: number;
  statusConta: StatusConta;
  ultimoPedido?: string; // ISO date
}

export interface HistoricoPedido {
  id: string;
  descricao: string; // resumo dos itens
  valorBrl: number;
  status: MercariStatus;
  dataSolicitacao: string;
  formaPagamento: "pix" | "cartao";
  parcelas: number;
}

// ---------------------------------------------------------------------------
// Configuração de taxas da GOM (fonte de verdade para o simulador das joiners)
// ---------------------------------------------------------------------------

export interface ConfigTaxasGOM {
  // Câmbio / conversão
  spreadWise: number; // % aplicado sobre a taxa (ex: 2.5 = 2,5%)
  taxaIdrBrl: number; // taxa comercial IDR → BRL (ex: 0.000286)
  fatorIdrJpy: number; // fator JPY → IDR (ex: 123)
  acrescimoBaseJpy: number; // acréscimo fixo em JPY antes da conversão (ex: 200)
  // Markup por tipo de item (BRL por unidade — oculto para a Joiner)
  markupItens: Record<ItemKey, number>;
}

export type ItemKey =
  "photocard" | "postcard" | "adesivo" | "pequeno" | "pelucia_pequena" | "album" | "grande";

export const ITEM_META: Record<ItemKey, { label: string; icone: IconeNome }> = {
  photocard: { label: "photocard", icone: "poker" },
  postcard: { label: "postcard", icone: "mail" },
  adesivo: { label: "adesivo (cartela)", icone: "stickers" },
  pequeno: { label: "item peq. (outros merchs)", icone: "box" },
  pelucia_pequena: { label: "pelúcia pequena", icone: "bear" },
  album: { label: "álbum", icone: "music-cd" },
  grande: { label: "item grande (>15cm)", icone: "gift" },
};
