/**
 * Comunidade de uma GOM: a conta da GOM (dona) + as administradoras que ela cadastrou.
 *
 * Cada membro usa o próprio login. Com a comunidade aberta, tem o role GOM (`gomId` = conta da dona)
 * e vê os mesmos dados: CEGs, fila, mensagens, claims. A admin entra com o código da equipe e a
 * aprovação da dona. Só a dona remove administradoras e edita os dados da comunidade.
 */

import type { Autoria } from "./autoria";
import type { TipoChavePix } from "./pix";

export type PapelComunidade = "DONA" | "ADMIN";

/** Quem é da equipe abre a própria comunidade de dois jeitos: para gerir ou para comprar. */
export type ComoAbrir = "EQUIPE" | "JOINER";

/** Comunidade que a conta pode abrir, para o seletor. O papel é o dela ali. */
export interface ComunidadeDaConta {
  id: string;
  nome: string;
  logoUrl?: string;
  papel: PapelComunidade | "JOINER";
  /** false: saiu, mas tem compras ou conversa lá como joiner. */
  participa: boolean;
  /** O que a comunidade espera desta conta. */
  pendencias: number;
  ativa: boolean;
}

/** Um jeito de entrar no app: a comunidade e o lado dela que abre. */
export interface AcessoComunidade extends ComunidadeDaConta {
  como: ComoAbrir;
  detalhe: string;
}

export interface Comunidade {
  id: string;
  nome: string;
  instagram?: string;
  /** Aparece no topo do app e nas notificações; ausente = a da KNODORI. */
  logoUrl?: string;
  /** Conta da GOM dona — escopo de todos os dados da comunidade. */
  gomId: string;
  criadaEm: string; // ISO
  /** Código que a GOM passa para quem quer entrar (só a equipe recebe). */
  codigoEntrada?: string;
  /** false: qualquer conta entra na hora. true: só com o código e a aprovação da equipe. */
  trancada?: boolean;
  /** Código para entrar na equipe como admin (só a dona recebe). */
  codigoEquipe?: string;
  atualizadoPor?: Autoria;
  recebimento?: Recebimento;
}

/** Como a comunidade recebe. Joiners dela veem na hora de pagar. */
export interface DadosRecebimento {
  pix: { tipo: TipoChavePix; chave: string; nome: string; cidade: string } | null;
  /** Para combinar o pagamento no cartão; vazio = sem WhatsApp. */
  whatsapp: string;
}

export interface Recebimento extends DadosRecebimento {
  por?: Autoria;
}

/** Pedido de entrada que a equipe precisa responder. */
export interface PedidoEntrada {
  id: string;
  /** ADMIN: usou o código da equipe. Só a dona vê e responde. */
  papel: "JOINER" | "ADMIN";
  idade?: number;
  nome: string;
  username: string;
  avatarUrl?: string;
  criadoEm: string; // ISO
}

/** Pedido de entrada visto por quem o fez. */
export interface MeuPedidoEntrada {
  id: string;
  papel: "JOINER" | "ADMIN";
  comunidade: string;
  status: "PENDENTE" | "RECUSADO";
  criadoEm: string; // ISO
}

/** Pedido de cadastro de comunidade visto por quem o fez. */
export interface MeuCadastroComunidade {
  id: string;
  nome: string;
  status: "PENDENTE" | "RECUSADO";
  resposta: string | null;
  criadoEm: string; // ISO
}

/** Pedido de cadastro de comunidade na fila da admin da plataforma. */
export interface CadastroComunidade {
  id: string;
  nome: string;
  instagram?: string;
  mensagem?: string;
  criadoEm: string; // ISO
  gom: {
    nome: string;
    username: string;
    email: string;
    /** Comprovado pelo Google ou pelo link de senha. */
    emailVerificado: boolean;
    idade?: number;
    avatarUrl?: string;
  };
}

export interface DadosCadastroComunidade {
  nome: string;
  instagram: string;
  mensagem: string;
  /** Versão aceita do termo da GOM. */
  aceite: string;
}

export interface MembroComunidade {
  id: string;
  userId: string;
  comunidadeId: string;
  nome: string;
  email: string;
  username: string;
  avatarUrl?: string;
  papel: PapelComunidade;
  adicionadoEm: string; // ISO
  ultimoAcesso?: string; // ISO
  /** Quem aprovou a entrada da admin. */
  adicionadoPor?: Autoria;
}

/** Papel na comunidade, para o seletor. */
export const PAPEL_LABEL: Record<ComunidadeDaConta["papel"], string> = {
  DONA: "responsável",
  ADMIN: "admin",
  JOINER: "joiner",
};

export const PAPEL_META: Record<PapelComunidade, { label: string; badge: string }> = {
  DONA: { label: "responsável", badge: "bg-primary/10 text-primary ring-1 ring-primary/30" },
  ADMIN: { label: "admin", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
};
