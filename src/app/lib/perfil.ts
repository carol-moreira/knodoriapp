import type { Anuncio } from "./anuncios";
import type { Imagem } from "./imagem-types";

/** Item da pessoa em uma comunidade. */
export interface ItemPerfil {
  id: string;
  descricao: string;
  /** Nome da CEG ou "Mercari". */
  origem: string;
  /** Daqui para baixo, só para a própria pessoa e a equipe da comunidade. */
  fotos?: Imagem[];
  valorCents?: number;
  pago?: boolean;
  data?: string; // ISO
}

export interface AtividadePerfil {
  id: string;
  tipo: "ENTRADA" | "CLAIM" | "MERCARI" | "FEEDBACK" | "PAGAMENTO" | "REPASSE" | "ENVIO";
  texto: string;
  em: string; // ISO
}

/** O que a pessoa tem e fez em uma comunidade. */
export interface PerfilNaComunidade {
  id: string;
  nome: string;
  /** Com valores, pagamentos e o que está em andamento (a própria pessoa e a equipe). */
  completo: boolean;
  totalItens: number;
  itens: ItemPerfil[];
  /** Só para a própria pessoa e a equipe da comunidade. */
  atividades?: AtividadePerfil[];
  totalPagoCents?: number;
  /** Só para a equipe. */
  contato?: { telefone: string | null; idade: number | null };
}

/** Resposta de GET /api/perfis/:username. Nunca inclui e-mail ou role. */
export interface PerfilPublico {
  nome: string;
  username: string; // com @
  avatarUrl: string | null;
  capaUrl: string | null;
  faves: string | null;
  wishlistUrl: string | null;
  desde: string; // ISO
  /** É o perfil de quem está logada. */
  meu: boolean;
  privado: boolean;
  /** Privado para quem está olhando: vieram só nome, @, foto e capa. */
  restrito: boolean;
  /** Só se a pessoa deixou visível na conta. */
  telefone?: string;
  /** Do joiner shop; vazio com o perfil restrito. */
  anuncios: Anuncio[];
  /**
   * No próprio perfil, todas em que a pessoa está, com a aberta primeiro. No de outra pessoa, só a
   * aberta, se for em comum; vazio com o perfil restrito.
   */
  comunidades: PerfilNaComunidade[];
}

/** O servidor aceita imagens de até ~700 KB (guardadas no banco). */
const MAX_IMAGEM_BYTES = 700 * 1024;

/** Lê uma imagem escolhida pela pessoa como data URL; rejeita com a mensagem para a tela. */
export function lerImagem(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    return Promise.reject(new Error("selecione uma imagem (JPG, PNG, WebP ou GIF)."));
  }
  if (file.size > MAX_IMAGEM_BYTES) {
    return Promise.reject(new Error("imagem muito grande. máximo 700 KB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("não foi possível ler a imagem."));
    reader.readAsDataURL(file);
  });
}

/** Link http(s) válido (mesma regra do servidor). */
export function linkHttp(valor: string): boolean {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** "@ana.k" → ["/perfil", "ana.k"], para routerLink. */
export const rotaPerfil = (username: string) => ["/perfil", username.replace(/^@/, "")];
