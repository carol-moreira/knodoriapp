import type { Imagem } from "@/lib/imagem-types";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";

import type { AvulsoStatus, CegStatus } from "@/lib/ceg-status";
import type { Comprovante } from "@/lib/comprovante";
import type { OrigemItem } from "@/lib/envios-types";
import {
  MERCARI_STATUS_META,
  etapaMercari,
  type MercariStatus,
  type SolicitacaoGOM,
} from "@/lib/gom-types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Pedido Mercari na visão da joiner — derivado da fila da GOM (PedidosMercariService). */
export interface PedidoJoiner {
  id: string;
  /** Caixa mercari (CEG) do pedido; vazio enquanto a compra não é confirmada. */
  cegId: string;
  cegNome: string;
  linkMercari: string;
  valorJpy: number;
  valorBrl: number;
  itens: Record<string, number>;
  formaPagamento: "pix" | "cartao";
  parcelas?: number;
  status: MercariStatus;
  dataSolicitacao: string;
  gomUsername: string;
  rastreio?: string;
  pagamentoConfirmado: boolean;
  envioLiberado: boolean;
  /** Proof da compra enviado pela GOM. */
  imagens?: string[];
  /** Comprovantes do pagamento do pedido. */
  comprovantes: Comprovante[];
  /** Frete e taxas cobrados desta joiner na caixa. */
  cobrancas: CobrancaDoPedido[];
}

/** Uma cobrança de frete e taxas da caixa, na parte da joiner. */
export interface CobrancaDoPedido {
  id: string;
  valor: number;
  pago: boolean;
  comprovantes: Comprovante[];
}

export function toPedidoJoiner(s: SolicitacaoGOM, cobrancas: CobrancaDoPedido[]): PedidoJoiner {
  return {
    id: s.id,
    cegId: s.cegId ?? "",
    cegNome: s.cegNome ?? "aguardando caixa",
    linkMercari: s.linkMercari,
    valorJpy: s.valorJpy,
    valorBrl: s.valorBrl,
    itens: s.itens,
    formaPagamento: s.formaPagamento,
    parcelas: s.parcelas,
    status: s.status,
    dataSolicitacao: s.dataSolicitacao,
    gomUsername: s.gomUsername ?? "",
    rastreio: s.rastreio,
    pagamentoConfirmado: etapaMercari(s.status) >= etapaMercari("PAGO"),
    envioLiberado: s.status === "ENVIO_LIBERADO",
    imagens: s.proofs,
    comprovantes: s.comprovantes ?? [],
    cobrancas,
  };
}

/** Item ganho por claim confirmado, de CEG ou avulso. */
export interface ItemClaimJoiner {
  cegId: string;
  id: string;
  origem: "CEG" | "AVULSO";
  codigo: string;
  nome: string;
  cegNome: string;
  /** O da CEG ou, no avulso, o do próprio item. */
  status: CegStatus | AvulsoStatus;
  valor: number;
  /** Taxa de atraso em aberto. */
  atraso: number;
  /** Quando o claim foi confirmado (ISO). */
  data: string;
  pago: boolean;
  comprovantes: Comprovante[];
  avaria?: string;
  /** Fotos (proof) do item. */
  fotos?: Imagem[];
}

/** NA_FILA: pedido mercari que a equipe ainda não liberou para pagamento. */
export type SituacaoCompra = "NA_FILA" | "A_PAGAR" | "EM_CONFERENCIA" | "PAGO";
export type OrigemCompra = "MERCARI" | "CEG" | "AVULSO";

export const SITUACAO_META: Record<SituacaoCompra, { label: string; badge: string }> = {
  NA_FILA: { label: "na fila", badge: "bg-muted text-muted-foreground" },
  A_PAGAR: { label: "a pagar", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  EM_CONFERENCIA: {
    label: "em conferência",
    badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200",
  },
  PAGO: { label: "pago", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
};

export const ORIGEM_COMPRA: Record<OrigemCompra, string> = {
  MERCARI: "mercari",
  CEG: "CEG",
  AVULSO: "avulso",
};

/** O que falta pagar de um registro: nada, o pagamento, ou só a conferência da equipe. */
const situacao = (pago: boolean, comprovantes: Comprovante[]): SituacaoCompra =>
  pago ? "PAGO" : comprovantes.length ? "EM_CONFERENCIA" : "A_PAGAR";

export const situacaoDoClaim = (i: ItemClaimJoiner) => situacao(i.pago, i.comprovantes);

/** Depois de pago, o pedido volta a ter algo a pagar se a caixa cobrar frete e taxas. */
export function situacaoDoPedido(p: PedidoJoiner): SituacaoCompra {
  if (p.status === "PENDENTE") return "NA_FILA";
  if (!p.pagamentoConfirmado) return situacao(false, p.comprovantes);
  const abertas = p.cobrancas.filter((c) => !c.pago);
  if (abertas.some((c) => !c.comprovantes.length)) return "A_PAGAR";
  return abertas.length ? "EM_CONFERENCIA" : "PAGO";
}

/** Item escolhido para repasse. */
export interface ItemRepasse {
  origem: OrigemItem;
  refId: string;
  descricao: string;
  cegNome: string;
  valor: number;
}

export const repasseDoPedido = (p: PedidoJoiner): ItemRepasse => ({
  origem: "MERCARI",
  refId: p.id,
  descricao: resumoItens(p.itens),
  cegNome: p.cegNome,
  valor: p.valorBrl,
});

export const repasseDoClaim = (i: ItemClaimJoiner): ItemRepasse => ({
  origem: "CLAIM",
  refId: i.id,
  descricao: `#${i.codigo} ${i.nome}`,
  cegNome: i.cegNome,
  valor: i.valor,
});

// ---------------------------------------------------------------------------
// Steps e metadados de status (as 9 etapas da fila agrupadas em 6 passos)
// ---------------------------------------------------------------------------

export const STEPS: { label: string; icon: IconeNome }[] = [
  { label: "solicitado", icon: "time" },
  { label: "pagamento", icon: "wallet" },
  { label: "comprado", icon: "shopping" },
  { label: "warehouse", icon: "factory-building" },
  { label: "em trânsito", icon: "transporter" },
  { label: "chegou", icon: "check-one" },
];

export const STEP_INDEX: Record<MercariStatus, number> = {
  PENDENTE: 0,
  AGUARDANDO_PAGAMENTO: 1,
  PAGO: 1,
  PEDIDO_FEITO: 2,
  COMPRADO: 2,
  NA_WAREHOUSE: 3,
  CAIXA_FECHADA: 4,
  CHEGOU_GOM: 5,
  ENVIO_LIBERADO: 5,
};

export const STATUS_BADGE = Object.fromEntries(
  Object.entries(MERCARI_STATUS_META).map(([k, m]) => [k, m.badge]),
) as Record<MercariStatus, string>;

export const STATUS_LABEL: Record<MercariStatus, string> = {
  ...(Object.fromEntries(
    Object.entries(MERCARI_STATUS_META).map(([k, m]) => [k, m.label]),
  ) as Record<MercariStatus, string>),
  AGUARDANDO_PAGAMENTO: "aguardando PIX",
};

export const BAR_COLOR: Partial<Record<MercariStatus, string>> = {
  PENDENTE: "bg-amber-400",
  AGUARDANDO_PAGAMENTO: "bg-blue-500",
  PAGO: "bg-indigo-500",
  PEDIDO_FEITO: "bg-violet-500",
  COMPRADO: "bg-lime-500",
  NA_WAREHOUSE: "bg-teal-500",
  CAIXA_FECHADA: "bg-sky-500",
  CHEGOU_GOM: "bg-orange-500",
};

export const ITEM_LABELS: Record<string, string> = {
  photocard: "photocard",
  postcard: "postcard",
  adesivo: "adesivo",
  pequeno: "merch peq.",
  pelucia_pequena: "pelúcia",
  album: "álbum",
  grande: "item grande",
};

export const INPUT_CLS =
  "w-full rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20 placeholder:text-muted-foreground/60";

// Endereço e UFs vivem em lib/envios-types (envio nacional)
export { BR_ESTADOS, type Endereco } from "@/lib/envios-types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

export function resumoItens(itens: Record<string, number>): string {
  return itensComQuantidade(itens)
    .map(([k, q]) => `${q}× ${ITEM_LABELS[k] ?? k}`)
    .join(" · ");
}

export function itensComQuantidade(itens: Record<string, number>): [string, number][] {
  return Object.entries(itens).filter(([, q]) => q > 0);
}
