/** Taxa de atraso da comunidade (tela e servidor). */

import type { Autoria } from "./autoria";
import { brl } from "./financeiro-types";

export const BASES_ATRASO = ["DIA", "ITEM", "CEG"] as const;
export type BaseAtraso = (typeof BASES_ATRASO)[number];

export const BASE_META: Record<BaseAtraso, { label: string; ajuda: string }> = {
  DIA: {
    label: "por dia",
    ajuda: "soma a cada dia de atraso, uma vez por CEG, sem multiplicar pelos itens.",
  },
  ITEM: { label: "por item", ajuda: "cobrada uma vez em cada item atrasado." },
  CEG: { label: "por CEG", ajuda: "cobrada uma vez só, não importa quantos itens ou dias." },
};

export const PRAZO_MAX = 90;
/** Prazo sugerido quando a comunidade não tem taxa de atraso. */
export const PRAZO_PADRAO = 7;

export interface TaxaAtraso {
  valor: number;
  base: BaseAtraso;
  /** Dias para pagar, contados da confirmação do claim ou da cobrança. */
  prazoDias: number;
  por?: Autoria;
}

const dias = (n: number) => (n === 1 ? "1 dia" : `${n} dias`);

/** "R$ 2,00 por dia de atraso. o prazo para pagar é de 7 dias." */
export function regraAtraso({ valor, base, prazoDias }: TaxaAtraso): string {
  const quanto = {
    DIA: "por dia de atraso em cada CEG",
    ITEM: "por item em atraso",
    CEG: "por CEG com pagamento em atraso",
  }[base];
  return `${brl(valor)} ${quanto}. o prazo para pagar é de ${dias(prazoDias)}.`;
}

/** Hoje no horário de Brasília, AAAA-MM-DD, mais `somar` dias. */
export function diaBrasilia(somar = 0): string {
  return new Date(Date.now() - 3 * 3_600_000 + somar * 86_400_000).toISOString().slice(0, 10);
}

/** "2027-01-06" → "06/01" */
export const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
