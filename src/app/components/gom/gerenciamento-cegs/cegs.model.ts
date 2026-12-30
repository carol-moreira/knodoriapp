import type { Autoria } from "@/lib/autoria";
import type { Comprovante } from "@/lib/comprovante";
import { CEG_STATUS_META, TODOS_STATUS, type CegStatus } from "@/lib/ceg-status";
import type { Moeda, Origem, Pais } from "@/lib/origem";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export { CEG_STATUS_META, type CegStatus };

export interface CegGOM {
  /** Chave interna (API) — não aparece na interface. */
  id: string;
  /** "CEG-001" — código legível, gerado na criação e único na comunidade (CegsService). */
  codigo: string;
  /** Comunidade dona da CEG — as joiners dela veem a CEG na vitrine. */
  comunidadeId: string;
  nome: string;
  origem: Origem;
  /** Só em CEGs inter; as antigas em USD não têm. */
  pais?: Pais;
  prazo: string;
  status: CegStatus;
  qtdJoiners: number;
  qtdItens: number;
  /** Definida pela origem (lib/origem.ts). Os valores dos itens são sempre em BRL. */
  moeda: Moeda;
  /** Valem para a CEG inteira; cada item também pode ter as suas. */
  tags: string[];
  /** Caixa mercari: CEG que agrupa os pedidos Mercari confirmados. */
  tipo?: "CAIXA_MERCARI";
  /** CEG interna dos itens avulsos da comunidade: só aparece nas salas de claims. */
  avulsos?: true;
  /** Imagens da CEG inteira. Item de CEG não tem foto própria. */
  imagens?: { id: string; url: string }[];
  /** Frete internacional + taxas cobrados das joiners da caixa (após o fechamento). */
  cobranca?: CobrancaCaixa;
  /** Última alteração feita por alguém da equipe (criação, edição, status). */
  atualizadoPor?: Autoria;
}

export interface CobrancaCaixa {
  freteTotal: number;
  taxaPorJoiner: number;
  /** joinerId → valor cobrado (frete rateado + taxa). */
  porJoiner: Record<string, number>;
  data: string; // ISO
  /** Joiners que já pagaram o frete + taxas desta caixa. */
  pagoPor?: string[];
  /** joinerId → comprovantes do pagamento do frete + taxas. */
  comprovantes?: Record<string, Comprovante[]>;
  /** Quem lançou a cobrança. */
  por?: Autoria;
}

/** O que uma joiner deve e já pagou em uma CEG (soma dos itens dela). */
export interface PagamentoJoiner {
  joinerId: string;
  joinerNome: string;
  joinerUsername: string;
  qtdItens: number;
  valorTotal: number;
  valorPago: number;
  status: "PENDENTE" | "PARCIAL" | "PAGO";
  /** ISO do item em aberto mais antigo. */
  emAbertoDesde?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const PAGAMENTO_META = {
  PENDENTE: { label: "pendente", cls: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  PARCIAL: { label: "parcial", cls: "bg-blue-50 text-blue-700 ring-1 ring-blue-200" },
  PAGO: { label: "pago", cls: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
};

export const FILTROS: { label: string; value: CegStatus | "TODAS" }[] = [
  { label: "todas", value: "TODAS" },
  ...TODOS_STATUS.map((value) => ({ label: CEG_STATUS_META[value].label, value })),
];

/** Imagens por CEG. */
export const MAX_IMAGENS_CEG = 10;

export const INPUT_CLS =
  "w-full rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20 placeholder:text-muted-foreground/60";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function fmtDate(iso: string) {
  if (!iso) return "sem prazo";
  // "2026-06-30" puro é lido como meia-noite UTC (dia 29 no Brasil): força o horário local.
  const data = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(data.getTime())) return "sem prazo";
  return data.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
}
