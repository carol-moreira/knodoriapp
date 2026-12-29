/**
 * Feedbacks da comunidade (/feedbacks): a avaliação de cada item entregue, as avaliações antigas do
 * envio inteiro e as imagens incluídas pela equipe. As regras ficam em server/feedbacks.ts.
 */

import type { Autoria } from "./autoria";
import type { ItemEnvio } from "./envios-types";

export const MAX_TEXTO_FEEDBACK = 1000;
/** Imagens que a equipe envia de uma vez. */
export const MAX_IMAGENS_EQUIPE = 10;
export const FEEDBACKS_POR_PAGINA = 12;
export const ESTRELAS = [1, 2, 3, 4, 5] as const;

/** ITEM: um item entregue. ENVIO: avaliação antiga do pacote. EQUIPE: imagem da equipe. */
export type TipoFeedback = "ITEM" | "ENVIO" | "EQUIPE";

export interface Feedback {
  id: string;
  tipo: TipoFeedback;
  /** 1 a 5; vazio nas imagens da equipe. */
  nota?: number;
  texto?: string;
  /** Item avaliado ("#A1 pc jake · haul golden hour"). */
  item?: string;
  /** Endereço da foto (GET /api/feedbacks/:id/foto). */
  foto?: string;
  por: Autoria;
  avatarUrl?: string;
  editado: boolean;
  /** Escrito pela conta logada. */
  meu: boolean;
  /** Fora da galeria: só a equipe e quem escreveu veem. */
  oculto: boolean;
  /** Quem ocultou (só para a equipe). */
  ocultoPor?: Autoria;
}

/** Números da galeria: só avaliações visíveis, sem as imagens da equipe. */
export interface ResumoFeedbacks {
  total: number;
  /** null sem nenhuma avaliação. */
  media: number | null;
  /** Quantidade de cada nota: posição 0 = 1 estrela. */
  porEstrela: number[];
}

export interface PaginaFeedbacks {
  feedbacks: Feedback[];
  /** Cursor da próxima página; null no fim. */
  proximo: string | null;
  resumo: ResumoFeedbacks;
}

export interface FiltroFeedbacks {
  estrelas: number | null;
  comFoto: boolean;
  /** Só para a equipe: o que está fora da galeria. */
  ocultos: boolean;
}

/** Item entregue que ainda não tem feedback. */
export type ItemParaAvaliar = Pick<ItemEnvio, "origem" | "refId" | "descricao" | "cegNome">;

export interface DadosFeedback {
  nota: number;
  texto: string;
  /** Foto nova. */
  foto?: File;
  /** Edição: tira a foto que já existe. */
  removerFoto?: boolean;
}
