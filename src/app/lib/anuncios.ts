/** Joiner shopping: anúncios de venda entre joiners da comunidade (tela e servidor). */

import type { Imagem } from "./imagem-types";

export type TipoAnuncio = "SET" | "UNITARIO";
export const STATUS_ANUNCIO = ["DISPONIVEL", "RESERVADO", "VENDIDO"] as const;
export type StatusAnuncio = (typeof STATUS_ANUNCIO)[number];

export const STATUS_ANUNCIO_META: Record<StatusAnuncio, { label: string; badge: string }> = {
  DISPONIVEL: { label: "disponível", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  RESERVADO: { label: "reservado", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  VENDIDO: { label: "vendido", badge: "bg-muted text-muted-foreground" },
};

export const MAX_TITULO_ANUNCIO = 80;
export const MAX_DESCRICAO_ANUNCIO = 600;
export const MAX_NOME_ITEM = 100;
export const MAX_CONTATO = 120;
export const MAX_ITENS_ANUNCIO = 30;
export const MAX_FOTOS_ANUNCIO = 10;
/** Responsabilidade pela venda: aparece na página, ao anunciar e ao mostrar interesse. */
export const AVISO_VENDA =
  "toda a comunicação da venda é feita entre quem vende e quem compra. a KNODORI e quem é responsável pela comunidade não têm responsabilidade pelo processo de compra, como pagamento, entrega e estado do item.";

/** Anúncios por pessoa em cada comunidade. */
export const MAX_ANUNCIOS = 50;

export interface ItemAnuncio {
  id: string;
  nome: string;
  /** Reais; ausente em um set. */
  valor?: number;
  status: StatusAnuncio;
}

export interface Anuncio {
  id: string;
  tipo: TipoAnuncio;
  titulo: string;
  descricao?: string;
  /** Valor do set, em reais. */
  valor?: number;
  itens: ItemAnuncio[];
  fotos: Imagem[];
  autor: { nome: string; username: string; avatarUrl: string | null };
  /** É de quem está olhando. */
  meu: boolean;
  /** Telefone de quem anuncia, só se a pessoa deixou visível na conta. */
  whatsapp?: string;
  contato?: string;
  criadoEm: string; // ISO
  oculto: boolean;
  /** O interesse de quem está olhando: ids dos itens (vazio = o set). */
  meuInteresse?: { itens: string[] };
  /** Só para quem anunciou. */
  interesses?: Interesse[];
}

/** Alguém que quer comprar e deixou um contato para quem vende. */
export interface Interesse {
  id: string;
  pessoa: { nome: string; username: string; avatarUrl: string | null };
  /** Nomes dos itens; vazio = o anúncio inteiro. */
  itens: string[];
  whatsapp?: string;
  contato?: string;
  em: string; // ISO
}

export interface DadosInteresse {
  /** Ids dos itens, na venda por unidade. */
  itens: string[];
  /** Mostra o telefone da conta para quem vende. */
  telefone: boolean;
  contato: string;
}

/** O que o formulário envia. O item com `id` mantém a situação. */
export interface DadosAnuncio {
  tipo: TipoAnuncio;
  titulo: string;
  descricao: string;
  valor?: number;
  itens: { id?: string; nome: string; valor?: number }[];
  contato: string;
}

/** Situação do anúncio inteiro: ainda à venda enquanto algum item estiver. */
export const statusDoAnuncio = (a: Pick<Anuncio, "itens">): StatusAnuncio =>
  STATUS_ANUNCIO.find((s) => a.itens.some((i) => i.status === s)) ?? "VENDIDO";
