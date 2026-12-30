/** Frete e taxas cobrados na CEG, por tipo de item (tela e servidor). */

import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";
import { ITEM_META, type ItemKey } from "./gom-types";

/** As categorias dos itens, mais os que não têm nenhuma. */
export const TIPOS_COBRANCA = [...(Object.keys(ITEM_META) as ItemKey[]), "sem_categoria"] as const;
export type TipoCobranca = ItemKey | "sem_categoria";

export const nomeDoTipo = (t: TipoCobranca) =>
  t === "sem_categoria" ? "sem categoria" : ITEM_META[t].label;

/** Reais por unidade. */
export type ValoresPorTipo = Partial<Record<TipoCobranca, { frete: number; taxa: number }>>;
export type ItensPorTipo = Partial<Record<TipoCobranca, number>>;

/** Quem tem itens comprados na CEG, com a quantidade de cada tipo. */
export interface JoinerACobrar {
  id: string;
  nome: string;
  username: string;
  itens: ItensPorTipo;
}

export interface CobrancaDaJoiner {
  joinerId: string;
  nome: string;
  username: string;
  itens: ItensPorTipo;
  frete: number;
  taxa: number;
  /** Taxa de atraso em aberto. */
  atraso?: number;
  pago: boolean;
  comprovantes: Comprovante[];
}

/** Uma cobrança de frete e taxas. A joiner só recebe a parte dela. */
export interface CobrancaCeg {
  id: string;
  valores: ValoresPorTipo;
  /** Último dia para pagar, AAAA-MM-DD (as antigas não têm). */
  vence?: string;
  joiners: CobrancaDaJoiner[];
  por?: Autoria;
  data: string; // ISO
}

/** Parte de uma joiner, em centavos: a quantidade de cada tipo vezes o valor por unidade. */
export function parteDaJoiner(itens: ItensPorTipo, valores: ValoresPorTipo) {
  let frete = 0;
  let taxa = 0;
  for (const t of TIPOS_COBRANCA) {
    const v = valores[t];
    if (!v) continue;
    frete += Math.round(v.frete * 100) * (itens[t] ?? 0);
    taxa += Math.round(v.taxa * 100) * (itens[t] ?? 0);
  }
  return { frete, taxa };
}

/** "2× photocard, 1× álbum" */
export const resumoPorTipo = (itens: ItensPorTipo) =>
  TIPOS_COBRANCA.filter((t) => itens[t])
    .map((t) => `${itens[t]}× ${nomeDoTipo(t)}`)
    .join(", ");

export const totalDaCobranca = (c: Pick<CobrancaDaJoiner, "frete" | "taxa" | "atraso">) =>
  (Math.round(c.frete * 100) + Math.round(c.taxa * 100) + Math.round((c.atraso ?? 0) * 100)) / 100;
