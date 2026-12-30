/**
 * Notificações in-app (tabela `notifications`). Quem cria é o servidor, junto com cada ação
 * (server/comum.ts) ou nos lembretes por tempo (server/alertas.ts).
 */

import type { ComoAbrir } from "./comunidade-types";

export type TipoNotificacao =
  // claims
  | "CLAIM_ABRE_EM_BREVE"
  | "CLAIM_ABERTO"
  | "CLAIM_NOVO"
  | "CLAIM_DECIDIDO"
  | "CLAIM_ITEM"
  | "REPASSE"
  // pacotes (envio nacional)
  | "PACOTE_NOVO"
  | "PACOTE_STATUS"
  | "PACOTE_AGUARDANDO"
  // CEGs e caixas mercari
  | "CEG_STATUS"
  | "CEG_NOVIDADE"
  | "CONSOLIDACAO_PRAZO"
  | "PEDIDO_NOVO"
  | "PEDIDO_STATUS"
  // financeiro
  | "COTACAO_FRETE"
  | "PRAZO_PAGAMENTO"
  | "COMPROVANTE_ENVIADO"
  | "PAGAMENTO_CONFIRMADO"
  | "COBRANCA"
  // geral
  | "MENSAGEM"
  | "MODERACAO";

/** Abas da central de notificações ("geral" só aparece em "todas"). */
export type CategoriaNotificacao = "CLAIMS" | "PACOTES" | "CEGS" | "FINANCEIRO" | "GERAL";

export const CATEGORIA_DO_TIPO: Record<TipoNotificacao, CategoriaNotificacao> = {
  CLAIM_ABRE_EM_BREVE: "CLAIMS",
  CLAIM_ABERTO: "CLAIMS",
  CLAIM_NOVO: "CLAIMS",
  CLAIM_DECIDIDO: "CLAIMS",
  CLAIM_ITEM: "CLAIMS",
  REPASSE: "CLAIMS",
  PACOTE_NOVO: "PACOTES",
  PACOTE_STATUS: "PACOTES",
  PACOTE_AGUARDANDO: "PACOTES",
  CEG_STATUS: "CEGS",
  CEG_NOVIDADE: "CEGS",
  CONSOLIDACAO_PRAZO: "CEGS",
  PEDIDO_NOVO: "CEGS",
  PEDIDO_STATUS: "CEGS",
  COTACAO_FRETE: "FINANCEIRO",
  PRAZO_PAGAMENTO: "FINANCEIRO",
  COMPROVANTE_ENVIADO: "FINANCEIRO",
  PAGAMENTO_CONFIRMADO: "FINANCEIRO",
  COBRANCA: "FINANCEIRO",
  MENSAGEM: "GERAL",
  MODERACAO: "GERAL",
};

export type FiltroNotificacao = "TODAS" | Exclude<CategoriaNotificacao, "GERAL">;

export const FILTROS_NOTIFICACAO: { value: FiltroNotificacao; label: string }[] = [
  { value: "TODAS", label: "todas" },
  { value: "CLAIMS", label: "claims" },
  { value: "PACOTES", label: "pacotes" },
  { value: "CEGS", label: "CEGs" },
  { value: "FINANCEIRO", label: "financeiro" },
];

export interface Notificacao {
  id: string;
  type: TipoNotificacao;
  title: string;
  message: string;
  /** Rota do app aberta ao tocar na notificação. */
  linkUrl?: string;
  /** Só quando não é do que está aberto agora: abrir troca para a comunidade, no jeito `como`. */
  comunidade?: { id: string; nome: string; como: ComoAbrir };
  /** Logo da comunidade do aviso; ausente = sem logo ou aviso da plataforma. */
  logoUrl?: string;
  readAt: string | null; // ISO
  createdAt: string; // ISO
}

/** "agora" · "há 5 min" · "há 3 h" · "ontem" · "12 jun". */
export function quandoNotificacao(iso: string, agora = Date.now()): string {
  const min = Math.floor((agora - Date.parse(iso)) / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  if (h < 48) return "ontem";
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}
