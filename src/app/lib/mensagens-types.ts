/**
 * Mensagens diretas entre joiner e GOM.
 * Uma conversa por joiner e comunidade; cada mensagem pode (ou não) estar vinculada a um pedido.
 */

import type { Autoria } from "./autoria";
import { ITEM_META, type ItemKey } from "./gom-types";

export const MAX_IMAGENS_MENSAGEM = 4;
export const MAX_IMAGEM_BYTES = 4 * 1024 * 1024;
export const MAX_TEXTO_MENSAGEM = 4000;
/** Leitura de um chat (diretas e claims): as mais recentes, no máximo. */
export const MAX_MENSAGENS_LEITURA = 300;
/** Formatos aceitos pelo servidor (conferidos pelo conteúdo). */
export const TIPOS_IMAGEM = ["image/png", "image/jpeg", "image/webp"];

export interface Conversa {
  /** Quem está do outro lado: a joiner (para a equipe) ou a comunidade (para a joiner). */
  id: string;
  /** Nome da joiner ou da comunidade. */
  nome: string;
  username: string;
  /** Foto da pessoa ou logo da comunidade. */
  avatarUrl?: string;
  /** Quem é a pessoa, no cabeçalho da conversa. */
  detalhe?: string;
  /** A joiner ainda participa da comunidade? Senão, a conversa é só leitura. */
  ativa: boolean;
  naoLidas: number;
  ultima?: { texto: string; data: string; minha: boolean; imagens: number; sobrePedido: boolean };
}

export interface Mensagem {
  id: string;
  /** Do lado de quem está logada (a equipe inteira fica do mesmo lado). */
  minha: boolean;
  texto: string;
  data: string; // ISO
  /** Pedido Mercari (SolicitacaoGOM.id) sobre o qual é a mensagem. */
  pedidoId?: string;
  /** Endereços das imagens (GET /api/mensagens/imagens/:id). */
  imagens?: string[];
  /** Lida pelo destinatário. */
  lida: boolean;
  /** Quem da equipe (ou da administração, no suporte) escreveu; nunca a própria conta. */
  enviadoPor?: Autoria;
}

/** Mensagem escrita aqui e ainda não confirmada pelo servidor. */
export interface EnvioNaTela {
  id: string;
  estado: "enviando" | "falhou";
  erro?: string;
}

export interface MensagemNaTela extends Mensagem {
  envio?: EnvioNaTela;
}

export interface NovaMensagem {
  texto: string;
  pedidoId?: string;
  imagens?: File[];
}

/** Resumo curto dos itens de um pedido ("2× photocard · 1× adesivo"). */
export function resumoItens(itens: Record<string, number>): string {
  return Object.entries(itens)
    .filter(([, q]) => q > 0)
    .map(([k, q]) => `${q}× ${ITEM_META[k as ItemKey]?.label ?? k}`)
    .join(" · ");
}
