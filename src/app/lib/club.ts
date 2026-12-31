/** dori.club: a parte da plataforma que não é de uma comunidade só (tela e servidor). */

export const CLUB = "dori.club";
export const ROTA_SHOP = "/club/shop";
export const ROTA_SOCIAL = "/club/social";
export const ROTA_COMUNIDADES = "/club/comunidades";

/** Uma comunidade da plataforma, na tela de comunidades. */
export interface ComunidadeNoClub {
  id: string;
  nome: string;
  instagram?: string;
  logoUrl?: string;
  /** @ de quem é responsável; ausente se o perfil é privado. */
  responsavel?: string;
  joiners: number;
  /** CEGs abertas e itens avulsos à venda. */
  cegsAbertas: number;
  avulsos: number;
  /** Precisa do código e da aprovação da equipe. */
  trancada: boolean;
  /** O papel de quem olha; ausente se não participa. */
  papel?: "EQUIPE" | "JOINER";
  /** Pedido de entrada esperando a equipe. */
  pendente: boolean;
}

/** Resposta de quem entra ou pede para entrar. */
export interface Entrada {
  comunidadeId: string;
  comunidade: string;
  /** false: o pedido espera a aprovação da equipe. */
  entrou: boolean;
}

/** Alguém na tela social. Quem tem o perfil privado não aparece. */
export interface PessoaSocial {
  nome: string;
  username: string; // com @
  avatarUrl: string | null;
  faves: string | null;
  /** Anúncios no joiner shop. */
  aVenda: number;
}

export interface PaginaSocial {
  pessoas: PessoaSocial[];
  temMais: boolean;
}

export const MAX_BUSCA_SOCIAL = 60;
