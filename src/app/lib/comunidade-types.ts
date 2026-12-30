/**
 * Comunidade de uma GOM: a conta da GOM (dona) + as administradoras que ela cadastrou.
 *
 * Cada membro faz login com o próprio e-mail. Ao entrar, o membro assume o role GOM no escopo da
 * comunidade (`gomId` = conta da dona) e vê os mesmos dados: CEGs, fila, mensagens, claims.
 * Só a dona cadastra/remove administradoras e edita os dados da comunidade.
 */

import type { Autoria } from "./autoria";

export type PapelComunidade = "DONA" | "ADMIN";

/** Comunidade de cuja equipe a conta faz parte, para o seletor. */
export interface EquipeDaConta {
  id: string;
  nome: string;
  papel: PapelComunidade;
  /** O mesmo que os contadores do menu: claims, envios e pedidos de entrada. */
  pendencias: number;
  ativa: boolean;
}

/** Comunidade que a joiner pode abrir, para o seletor. */
export interface ComunidadeDaJoiner {
  id: string;
  nome: string;
  /** false: ela saiu, mas tem compras ou conversa lá. */
  participa: boolean;
  /** Pagamentos sem comprovante e mensagens não lidas. */
  pendencias: number;
  ativa: boolean;
}

/** CONVIDADO até o primeiro login com o e-mail cadastrado. */
export type StatusMembro = "CONVIDADO" | "ATIVO";

export interface Comunidade {
  id: string;
  nome: string;
  instagram?: string;
  /** Conta da GOM dona — escopo de todos os dados da comunidade. */
  gomId: string;
  criadaEm: string; // ISO
  /** Código que a GOM passa para quem quer entrar (só a equipe recebe). */
  codigoEntrada?: string;
  atualizadoPor?: Autoria;
}

/** Pedido de entrada que a equipe precisa responder. */
export interface PedidoEntrada {
  id: string;
  nome: string;
  username: string;
  avatarUrl?: string;
  criadoEm: string; // ISO
}

/** Pedido de entrada visto pela joiner que o fez. */
export interface MeuPedidoEntrada {
  id: string;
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
  /** Conta vinculada; vazio enquanto o convite não foi aceito. */
  userId?: string;
  comunidadeId: string;
  nome: string;
  email: string;
  username: string;
  avatarUrl?: string;
  papel: PapelComunidade;
  status: StatusMembro;
  adicionadoEm: string; // ISO
  ultimoAcesso?: string; // ISO
  /** Quem cadastrou a admin. */
  adicionadoPor?: Autoria;
}

export const PAPEL_META: Record<PapelComunidade, { label: string; badge: string }> = {
  DONA: { label: "responsável", badge: "bg-primary/10 text-primary ring-1 ring-primary/30" },
  ADMIN: { label: "admin", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
};

export const STATUS_MEMBRO_META: Record<StatusMembro, { label: string; badge: string }> = {
  ATIVO: { label: "com acesso", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  CONVIDADO: {
    label: "aguardando 1º login",
    badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
  },
};
