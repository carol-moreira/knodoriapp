/** Imagem já guardada: da CEG ou de um item. */
export interface Imagem {
  id: string;
  url: string;
}

/** Imagens por requisição. Não limita o total: a tela envia em partes (ApiService.enviarImagens). */
export const IMAGENS_POR_ENVIO = 5;
