/**
 * Notificações in-app (tabela `notifications`). Quem cria é o servidor, junto com cada ação
 * (server/comum.ts) ou nos lembretes por tempo (server/alertas.ts).
 */

import type { UserRole } from "./auth";
import { CLUB } from "./club";
import type { ComoAbrir } from "./comunidade-types";

export type TipoNotificacao =
  // claims
  | "CLAIM_ABRE_EM_BREVE"
  | "CLAIM_ABERTO"
  | "CLAIM_NOVO"
  | "CLAIM_DECIDIDO"
  | "CLAIM_ITEM"
  | "REPASSE"
  // vitrine
  | "VITRINE_NOVO"
  | "VITRINE_SALE"
  // dori.club
  | "ANUNCIO_INTERESSE"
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
  VITRINE_NOVO: "GERAL",
  VITRINE_SALE: "GERAL",
  ANUNCIO_INTERESSE: "GERAL",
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

// ---------------------------------------------------------------------------
// Preferências de push (users.push_desligados)
// ---------------------------------------------------------------------------

/** O que a conta liga e desliga como push. O aviso continua na central. */
export type GrupoPush =
  | "MENSAGENS"
  | "CLAIMS"
  | "VITRINE"
  | "PROMOCOES"
  | "PAGAMENTOS"
  | "PEDIDOS"
  | "ENVIOS"
  | "REPASSES"
  | "CONTA";

/** Grupo de cada tipo: a tela e o envio do push (server/push.ts) usam só este mapa. */
export const GRUPO_DO_TIPO: Record<TipoNotificacao, GrupoPush> = {
  MENSAGEM: "MENSAGENS",
  CLAIM_ABRE_EM_BREVE: "CLAIMS",
  CLAIM_ABERTO: "CLAIMS",
  CLAIM_NOVO: "CLAIMS",
  CLAIM_DECIDIDO: "CLAIMS",
  CLAIM_ITEM: "CLAIMS",
  VITRINE_NOVO: "VITRINE",
  VITRINE_SALE: "PROMOCOES",
  PRAZO_PAGAMENTO: "PAGAMENTOS",
  COMPROVANTE_ENVIADO: "PAGAMENTOS",
  PAGAMENTO_CONFIRMADO: "PAGAMENTOS",
  COBRANCA: "PAGAMENTOS",
  CEG_STATUS: "PEDIDOS",
  CEG_NOVIDADE: "PEDIDOS",
  CONSOLIDACAO_PRAZO: "PEDIDOS",
  PEDIDO_NOVO: "PEDIDOS",
  PEDIDO_STATUS: "PEDIDOS",
  PACOTE_NOVO: "ENVIOS",
  PACOTE_STATUS: "ENVIOS",
  PACOTE_AGUARDANDO: "ENVIOS",
  COTACAO_FRETE: "ENVIOS",
  REPASSE: "REPASSES",
  ANUNCIO_INTERESSE: "REPASSES",
  MODERACAO: "CONTA",
};

/** Botões de preferências, na ordem da tela, com o que cada papel recebe em cada grupo. */
export const GRUPOS_PUSH: {
  value: GrupoPush;
  titulo: string;
  texto: Partial<Record<UserRole, string>>;
}[] = [
  {
    value: "MENSAGENS",
    titulo: "mensagens",
    texto: {
      JOINER: "conversa com a equipe e suporte.",
      GOM: "conversas com joiners e suporte.",
      ADMIN: "conversas do suporte.",
    },
  },
  {
    value: "CLAIMS",
    titulo: "claims",
    texto: {
      JOINER: "horário do claim, claim confirmado ou rejeitado e mudanças no item.",
      GOM: "claims novos nas CEGs e nos itens avulsos.",
    },
  },
  {
    value: "VITRINE",
    titulo: "vitrine",
    texto: { JOINER: "itens novos na vitrine da comunidade." },
  },
  {
    value: "PROMOCOES",
    titulo: "promoções",
    texto: { JOINER: "itens da vitrine que entraram em SALE." },
  },
  {
    value: "PAGAMENTOS",
    titulo: "pagamentos",
    texto: {
      JOINER: "cobranças, prazos e pagamento confirmado.",
      GOM: "comprovantes para conferir.",
    },
  },
  {
    value: "PEDIDOS",
    titulo: "pedidos e CEGs",
    texto: {
      JOINER: "pedidos mercari, status e novidades das CEGs.",
      GOM: "pedidos mercari novos e prazo das caixas.",
    },
  },
  {
    value: "ENVIOS",
    titulo: "envios",
    texto: {
      JOINER: "etapas do pacote e opções de frete.",
      GOM: "pedidos de envio e pacotes parados.",
    },
  },
  {
    value: "REPASSES",
    titulo: "repasses e joiner shop",
    texto: {
      JOINER: "seus repasses e interesse nos seus anúncios.",
      GOM: "repasses para conferir e interesse nos seus anúncios.",
    },
  },
  {
    value: "CONTA",
    titulo: "comunidade e conta",
    texto: {
      JOINER: "pedidos de entrada, cadastro de comunidade e moderação.",
      GOM: "pedidos de entrada e moderação.",
      ADMIN: "cadastros de comunidade e pedidos de moderação.",
    },
  },
];

export const ehGrupoPush = (s: string | undefined): s is GrupoPush =>
  GRUPOS_PUSH.some((g) => g.value === s);

/** De onde é o aviso: a comunidade ou, sem uma, a parte da plataforma. */
export function origemDoAviso(n: {
  type: TipoNotificacao;
  link: string | null;
  comunidade: string | null;
}): string {
  if (n.comunidade) return n.comunidade;
  if (n.type === "MENSAGEM") return "suporte";
  return /^\/club(\/|$)/.test(n.link ?? "") ? CLUB : "KNODORI";
}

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
  /** Nome da comunidade do aviso, ou "dori.club", "suporte" ou "KNODORI". Só para mostrar. */
  origem: string;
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
