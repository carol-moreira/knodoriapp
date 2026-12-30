/**
 * Status das CEGs, na ordem em que acontecem. Cada origem tem os seus; um item avulso pode usar
 * todos. Única tabela, usada pelas telas e pelo servidor.
 */

import type { Origem } from "./origem";

export const TODOS_STATUS = [
  "ABERTA",
  "FECHADA",
  "TRANSITO_WH",
  "CHEGOU_WH",
  "TRANSITO_BR",
  "CHEGOU_BR",
  "TRANSITO_GOM",
  "CHEGOU_GOM",
  "ENVIOS",
  "FINALIZADA",
] as const;

export type CegStatus = (typeof TODOS_STATUS)[number];

export const STATUS_DA_ORIGEM: Record<Origem, readonly CegStatus[]> = {
  INTER: [
    "ABERTA",
    "FECHADA",
    "TRANSITO_WH",
    "CHEGOU_WH",
    "TRANSITO_BR",
    "CHEGOU_BR",
    "ENVIOS",
    "FINALIZADA",
  ],
  NACIONAL: ["ABERTA", "FECHADA", "TRANSITO_GOM", "CHEGOU_GOM", "ENVIOS", "FINALIZADA"],
};

export const CEG_STATUS_META: Record<CegStatus, { label: string; badge: string }> = {
  ABERTA: { label: "aberta", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  FECHADA: { label: "fechada", badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200" },
  TRANSITO_WH: { label: "em trânsito WH", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  CHEGOU_WH: {
    label: "chegou WH",
    badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  },
  TRANSITO_BR: { label: "em trânsito BR", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  CHEGOU_BR: {
    label: "chegou BR",
    badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  },
  TRANSITO_GOM: { label: "em trânsito GOM", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  CHEGOU_GOM: {
    label: "chegou GOM",
    badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
  },
  ENVIOS: { label: "envios joiner", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  FINALIZADA: { label: "finalizada", badge: "bg-muted text-muted-foreground" },
};

/** Item de CEG pago só entra em envio a partir daqui. */
export const CEG_ENVIA: readonly CegStatus[] = ["ENVIOS", "FINALIZADA"];
/** O avulso que já está com a GOM também pode ser enviado. */
export const AVULSO_ENVIA: readonly CegStatus[] = ["CHEGOU_GOM", ...CEG_ENVIA];
/** Avulso nestes status não aparece na vitrine nem aceita claim. */
export const AVULSO_FORA_DA_VENDA: readonly CegStatus[] = ["FECHADA", "FINALIZADA"];

/** Ao trocar a origem: o mesmo status, se valer nela, ou o equivalente. */
export function statusNaOrigem(status: CegStatus, origem: Origem): CegStatus {
  if (STATUS_DA_ORIGEM[origem].includes(status)) return status;
  if (origem === "INTER") return status === "CHEGOU_GOM" ? "CHEGOU_BR" : "TRANSITO_BR";
  return status === "CHEGOU_BR" ? "CHEGOU_GOM" : "TRANSITO_GOM";
}

/** Etapas da CEG para a barra de progresso: as que já passaram (e a atual) vêm com `feita`. */
export function progresso(c: { origem: Origem; status: CegStatus }) {
  const etapas = STATUS_DA_ORIGEM[c.origem];
  const atual = etapas.indexOf(c.status);
  return etapas.map((status, i) => ({
    status,
    label: CEG_STATUS_META[status].label,
    feita: i <= atual,
  }));
}
