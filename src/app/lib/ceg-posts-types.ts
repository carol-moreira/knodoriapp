import type { Autoria } from "./autoria";

/**
 * COMUNICADO = novidade geral; AVISO = algo que pede atenção (prazo, pagamento, atraso…);
 * TAXACAO = a CEG foi taxada na importação; ALFANDEGA = liberada pela alfândega.
 */
export type CegPostTipo = "COMUNICADO" | "AVISO" | "TAXACAO" | "ALFANDEGA";

export interface CegPost {
  id: string;
  cegId: string;
  tipo: CegPostTipo;
  texto: string;
  autor: string;
  data: string; // ISO
  /** Quem publicou (dona ou admin). */
  por?: Autoria;
}

export const CEG_POST_META: Record<CegPostTipo, { label: string; badge: string }> = {
  COMUNICADO: { label: "comunicado", badge: "bg-primary/10 text-primary ring-1 ring-primary/30" },
  AVISO: { label: "aviso", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  TAXACAO: { label: "taxação", badge: "bg-rose-50 text-rose-700 ring-1 ring-rose-200" },
  ALFANDEGA: {
    label: "liberada na alfândega",
    badge: "bg-teal-50 text-teal-700 ring-1 ring-teal-200",
  },
};
