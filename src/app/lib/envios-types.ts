/**
 * Envio nacional: o pacote que a GOM despacha para a joiner no Brasil, juntando os itens que já
 * chegaram — pedidos Mercari com envio liberado e claims pagos de CEGs que chegaram.
 *
 * Status, nesta ordem:
 *   1. PENDENTE         — a joiner pediu (itens + endereço)
 *   2. EMBALADO         — a GOM separou e embalou
 *   3. AGUARDANDO       — intercorrência: transportadora, retenção, dados pendentes, problema
 *                         no envio… (pode acontecer em qualquer etapa até "a caminho"; a GOM
 *                         informa o motivo e depois retoma de onde parou)
 *   4. COTACAO_ENVIADA  — a GOM mandou as opções de frete por fora (chat ou WhatsApp); a joiner
 *                         paga a que escolher e anexa o comprovante. O app não guarda o valor
 *   5. FRETE_PAGO       — a GOM conferiu o comprovante
 *   6. A_CAMINHO        — postado com rastreio (retirada: pronto para retirar)
 *   7. ENTREGUE
 *   8. FEEDBACK_FEITO   — a joiner deu feedback de pelo menos um item do pacote
 * Retirada em mãos, marcada pela GOM no card, não tem frete: embalado → a caminho (pronto para retirada).
 * Cancelar (antes de "a caminho") apaga o pedido de envio e devolve os itens para "prontos".
 */

import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";

/** PAC e SEDEX só existem nos envios antigos. */
export type ModalidadeEnvio = "PAC" | "SEDEX" | "RETIRADA";
export type StatusEnvio =
  | "PENDENTE"
  | "EMBALADO"
  | "AGUARDANDO"
  | "COTACAO_ENVIADA"
  | "FRETE_PAGO"
  | "A_CAMINHO"
  | "ENTREGUE"
  | "FEEDBACK_FEITO";

export interface Endereco {
  cep: string;
  rua: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  estado: string;
}

/** Pedido mercari, ou item ganho por claim (de CEG ou avulso). */
export type OrigemItem = "MERCARI" | "CLAIM";

export interface ItemEnvio {
  origem: OrigemItem;
  /** SolicitacaoGOM.id (Mercari) ou CegItem.id (claim). */
  refId: string;
  descricao: string;
  /** CEG / caixa mercari de onde o item veio. */
  cegNome: string;
  /** Estrelas do feedback do item, se já tem. */
  nota?: number;
  /** Entregue e ainda sem feedback de quem comprou. */
  esperaFeedback?: boolean;
}

/** Cada mudança de etapa, assinada por quem fez. */
export interface EventoEnvio {
  status: StatusEnvio;
  por: Autoria;
  /** Frete, rastreio, motivo do "aguardando"… */
  nota?: string;
}

/** Avaliação antiga, do pacote inteiro. Hoje cada item tem a sua (lib/feedbacks-types.ts). */
export interface FeedbackEnvio {
  /** 1 a 5. */
  nota: number;
  texto?: string;
  por: Autoria;
}

export interface EnvioNacional {
  id: string;
  comunidadeId: string;
  joinerId: string;
  joinerNome: string;
  joinerUsername: string;
  joinerTelefone?: string;
  itens: ItemEnvio[];
  /** Vazio na retirada em mãos. */
  endereco?: Endereco;
  /** Vazia quando o frete é combinado fora do app. */
  modalidade?: ModalidadeEnvio;
  observacao?: string;
  /** Só nos envios antigos, cotados no app. */
  frete?: number;
  /** Prazo para pagar o frete (ISO), contado do envio das opções. */
  prazoPagamento?: string;
  /** Comprovantes do frete enviados pela joiner (ou anexados pela GOM ao confirmar). */
  comprovantes?: Comprovante[];
  rastreio?: string;
  status: StatusEnvio;
  eventos: EventoEnvio[];
  feedback?: FeedbackEnvio;
}

/** Item que já pode ser enviado, com a comunidade que está com ele. */
export interface ItemPronto extends ItemEnvio {
  comunidadeId: string;
}

/** Resposta de GET /api/envios. Para a GOM, `prontos` e `aCaminho` vêm vazios. */
export interface DadosEnvios {
  envios: EnvioNacional[];
  prontos: ItemPronto[];
  /** Claims confirmados da joiner que ainda não chegaram (ou não foram pagos). */
  aCaminho: number;
}

// ---------------------------------------------------------------------------
// Metadados de UI
// ---------------------------------------------------------------------------

export const MODALIDADE_LABEL: Record<ModalidadeEnvio, string> = {
  PAC: "PAC",
  SEDEX: "SEDEX",
  RETIRADA: "retirada em mãos",
};

/** Todos os status, na ordem oficial (filtros e listagens). */
export const ETAPAS_ENVIO: StatusEnvio[] = [
  "PENDENTE",
  "EMBALADO",
  "AGUARDANDO",
  "COTACAO_ENVIADA",
  "FRETE_PAGO",
  "A_CAMINHO",
  "ENTREGUE",
  "FEEDBACK_FEITO",
];

/** Dias para a joiner pagar o frete depois de receber as opções. */
export const PRAZO_PAGAMENTO_DIAS = 3;

/** Etapas em que a GOM ainda pode marcar "aguardando" ou cancelar. */
export const ANTES_DE_POSTAR: StatusEnvio[] = [
  "PENDENTE",
  "EMBALADO",
  "COTACAO_ENVIADA",
  "FRETE_PAGO",
];

export const STATUS_ENVIO_META: Record<
  StatusEnvio,
  { label: string; badge: string; descricao: string }
> = {
  PENDENTE: {
    label: "pendente",
    badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200",
    descricao: "pedido recebido — a equipe vai separar e embalar.",
  },
  EMBALADO: {
    label: "embalado",
    badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200",
    descricao: "itens embalados — a equipe vai mandar as opções de frete.",
  },
  AGUARDANDO: {
    label: "aguardando",
    badge: "bg-orange-50 text-orange-700 ring-1 ring-orange-300",
    descricao: "há uma pendência no envio — veja o motivo nas etapas.",
  },
  COTACAO_ENVIADA: {
    label: "opções de frete enviadas",
    badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
    descricao: "opções no chat ou no WhatsApp — pague a escolhida e anexe o comprovante.",
  },
  FRETE_PAGO: {
    label: "frete pago",
    badge: "bg-teal-50 text-teal-700 ring-1 ring-teal-200",
    descricao: "pagamento conferido — o pacote vai ser postado.",
  },
  A_CAMINHO: {
    label: "a caminho da entrega",
    badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200",
    descricao: "postado — acompanhe pelo rastreio.",
  },
  ENTREGUE: {
    label: "entregue",
    badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200",
    descricao: "pacote entregue — conte como chegou!",
  },
  FEEDBACK_FEITO: {
    label: "feedback feito",
    badge: "bg-primary/10 text-primary ring-1 ring-primary/30",
    descricao: "envio concluído com feedback.",
  },
};

/** Barra de progresso: etapas lineares da modalidade (sem "aguardando"). */
export function fluxoEnvio(modalidade?: ModalidadeEnvio): StatusEnvio[] {
  return ETAPAS_ENVIO.filter(
    (s) =>
      s !== "AGUARDANDO" &&
      !(modalidade === "RETIRADA" && (s === "COTACAO_ENVIADA" || s === "FRETE_PAGO")),
  );
}

/** Etapa em que o envio estava antes de entrar em "aguardando" (é para lá que ele volta). */
export function etapaAntesDeAguardar(envio: Pick<EnvioNacional, "eventos">): StatusEnvio {
  return [...envio.eventos].reverse().find((e) => e.status !== "AGUARDANDO")?.status ?? "PENDENTE";
}

/** Motivo do "aguardando" atual. */
export function motivoAguardando(envio: Pick<EnvioNacional, "eventos">): string | undefined {
  return [...envio.eventos].reverse().find((e) => e.status === "AGUARDANDO")?.nota;
}

/** Rótulo da etapa considerando a modalidade (retirada não vai "a caminho"). */
export function rotuloEtapa(status: StatusEnvio, modalidade?: ModalidadeEnvio): string {
  if (modalidade === "RETIRADA") {
    if (status === "A_CAMINHO") return "pronto para retirada";
    if (status === "ENTREGUE") return "retirado";
  }
  return STATUS_ENVIO_META[status].label;
}

/** Explicação da etapa. Na retirada não há frete nem postagem. */
export function descricaoEtapa(status: StatusEnvio, modalidade?: ModalidadeEnvio): string {
  if (modalidade === "RETIRADA") {
    if (status === "EMBALADO") return "itens embalados — a equipe avisa quando der para retirar.";
    if (status === "A_CAMINHO") return "tudo separado — combinem a retirada pelo chat.";
    if (status === "ENTREGUE") return "itens retirados — conte como chegou!";
  }
  return STATUS_ENVIO_META[status].descricao;
}

export const BR_ESTADOS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
];

export const ENDERECO_VAZIO: Endereco = {
  cep: "",
  rua: "",
  numero: "",
  complemento: "",
  bairro: "",
  cidade: "",
  estado: "SP",
};

export function enderecoValido(e: Endereco): boolean {
  return (
    e.cep.replace(/\D/g, "").length === 8 && !!(e.rua.trim() && e.numero.trim() && e.cidade.trim())
  );
}

/** "av. paulista, 1234 — apto 12 · bela vista · são paulo/SP · 01310-100" */
export function formatarEndereco(e: Endereco): string {
  const cep = e.cep.replace(/\D/g, "").replace(/^(\d{5})(\d{3})$/, "$1-$2");
  return [
    `${e.rua.trim()}, ${e.numero.trim()}${e.complemento.trim() ? ` — ${e.complemento.trim()}` : ""}`,
    e.bairro.trim(),
    `${e.cidade.trim()}/${e.estado}`,
    cep,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Rastreio nos Correios. */
export function linkRastreio(codigo: string): string {
  return `https://rastreamento.correios.com.br/app/index.php?objetos=${encodeURIComponent(codigo)}`;
}
