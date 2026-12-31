/** dori.club: a parte da plataforma que não é de nenhuma comunidade (tela e servidor). */

export const CLUB = "dori.club";
export const ROTA_SHOP = "/club/shop";
export const ROTA_SOCIAL = "/club/social";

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
