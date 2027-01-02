/**
 * Rodada de claims de uma CEG.
 *
 * A GOM cadastra os itens (CegItem) e agenda a abertura (CegSchedule). Na hora marcada o chat
 * da rodada aceita claims: a joiner só digita o código (ou o nome) do item e o claim sai com os
 * dados do perfil dela (nome, @ e WhatsApp). A GOM confirma ou rejeita; claims simultâneos no
 * mesmo item formam uma fila ordenada pelo timestamp do servidor (+ `seq` para empates).
 *
 * Relações: CegGOM 1─N CegItem · CegGOM 1─1 CegSchedule · CegItem 1─N Claim · User 1─N Claim
 *           ItemBanco 1─0..1 CegItem (o item do banco atrelado à CEG)
 * Contrato da API e arquitetura de tempo real: docs/claims.md
 */

import type { Grupo } from "./grupos";
import type { Imagem } from "./imagem-types";
import type { AvulsoStatus } from "./ceg-status";
import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";
import type { ItemKey } from "./gom-types";

// ---------------------------------------------------------------------------
// Entidades
// ---------------------------------------------------------------------------

/** DISPONIVEL → RESERVADO (há claim pendente) → CONFIRMADO (GOM aceitou). */
export type CegItemStatus = "DISPONIVEL" | "RESERVADO" | "CONFIRMADO";

export type PagamentoItem = "PENDENTE" | "PAGO";

export interface CegItem {
  id: string;
  cegId: string;
  /** Código que a joiner digita no chat (único por CEG, sem diferenciar maiúsculas). */
  codigo: string;
  /** Item correspondente no banco (ItemBanco.id): todo item de CEG tem um. Só a equipe recebe. */
  bancoId?: string;
  nome: string;
  /** Valor unitário em BRL, já com o desconto. */
  valor: number;
  /** Valor antes do desconto; só existe com desconto (SALE). */
  valorCheio?: number;
  status: CegItemStatus;
  /** Claim confirmado — dono do item. */
  claimId?: string;
  /** Só existe depois do claim confirmado. */
  pagamento?: PagamentoItem;
  /** Taxa de atraso em aberto. */
  atraso?: number;
  /** Comprovantes do pagamento (enviados pela joiner ou anexados pela GOM ao marcar pago). */
  comprovantes?: Comprovante[];
  /** Fotos (proof) do item no banco. */
  fotos?: Imagem[];
  /** Status do item: só de avulso (na CEG, vale o dela). */
  etapa?: AvulsoStatus;
  /** Do item no banco; as da CEG inteira ficam nela. */
  tags?: string[];
  /** Grupo que só sai com outros, se tiver. */
  grupo?: Grupo;
  /** Grupo de k-pop (lib/grupos-kpop.ts). */
  grupoKpop?: string;
  /** Item chegou avariado (amassado, riscado, faltando parte…). */
  avaria?: boolean;
  /** O que aconteceu com o item — visível para a dona do claim. */
  avariaNota?: string;
  /** A joiner largou o item (não pagou / desistiu). Só faz sentido com claim confirmado. */
  abandonado?: boolean;
  /** Última alteração (cadastro, edição, pagamento…) e quem fez. */
  atualizadoPor?: Autoria;
}

/** A joiner mandou o comprovante e a equipe ainda não marcou como pago. */
export const aguardaConferencia = (i: CegItem): boolean =>
  i.pagamento === "PENDENTE" && !i.abandonado && !!i.comprovantes?.length;

/** Item do banco na vitrine, sem CEG, até alguém pagar por ele. O `id` é o do banco. */
export interface ItemAvulso {
  id: string;
  comunidadeId: string;
  /** "ITM-0001" — também vale como código de claim no chat dos avulsos. */
  codigo: string;
  nome: string;
  valor: number;
  /** Valor antes do desconto; só existe com desconto (SALE). */
  valorCheio?: number;
  categoria?: ItemKey;
  /** Fotos (proof) do item. */
  fotos?: Imagem[];
  etapa: AvulsoStatus;
  /** false = reservado: a equipe segurou, ou o claim de alguém já foi confirmado. */
  aceitaClaim: boolean;
  /** O claim confirmado é da própria conta, e falta pagar. */
  meu: boolean;
  tags?: string[];
  /** Grupo que só sai com outros, se tiver. */
  grupo?: Grupo;
  /** Grupo de k-pop (lib/grupos-kpop.ts). */
  grupoKpop?: string;
  /** Quantos claims estão na fila. */
  naFila: number;
  /** Lugar da própria conta na fila, se já deu claim. */
  minhaPosicao?: number;
}

export interface CegSchedule {
  cegId: string;
  /** Abertura exata dos claims (ISO). */
  abreEm: string;
  /** Encerramento opcional (ISO); sem ele a rodada fica aberta até a GOM encerrar. */
  fechaEm?: string;
  /** Minutos de antecedência do aviso prévio (0 = sem aviso). */
  avisoMinutos: number;
  /** Quem agendou (ou reagendou / encerrou). */
  por?: Autoria;
}

export type ClaimStatus = "PENDENTE" | "CONFIRMADO" | "REJEITADO";

export interface Claim {
  id: string;
  cegId: string;
  itemId: string;
  /** Mensagem do chat que gerou o claim. */
  mensagemId: string;
  // Dados do perfil copiados no envio (snapshot) — a joiner não preenche nada.
  joinerId: string;
  joinerNome: string;
  joinerUsername: string;
  joinerTelefone?: string;
  /** Timestamp atribuído pelo servidor (ISO com ms). */
  criadoEm: string;
  /** Ordem de chegada no servidor — desempata claims no mesmo milissegundo. */
  seq: number;
  status: ClaimStatus;
  decididoEm?: string;
  motivo?: string;
  /** Quem da equipe confirmou ou rejeitou. */
  decididoPor?: Autoria;
}

export type ClaimMensagemTipo = "TEXTO" | "CLAIM" | "SISTEMA";

export interface ClaimMensagem {
  id: string;
  cegId: string;
  /** "sistema" nas mensagens automáticas. */
  autorId: string;
  autorUsername: string;
  texto: string;
  data: string; // ISO
  tipo: ClaimMensagemTipo;
  /** Claims gerados por esta mensagem. */
  claimIds?: string[];
}

export type EstadoRodada = "SEM_AGENDA" | "AGENDADA" | "ABERTA" | "ENCERRADA";

// ---------------------------------------------------------------------------
// Metadados de UI
// ---------------------------------------------------------------------------

export const ITEM_STATUS_META: Record<CegItemStatus, { label: string; badge: string }> = {
  DISPONIVEL: { label: "disponível", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  RESERVADO: { label: "reservado", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  CONFIRMADO: { label: "confirmado", badge: "bg-primary/10 text-primary ring-1 ring-primary/30" },
};

export const CLAIM_STATUS_META: Record<ClaimStatus, { label: string; badge: string }> = {
  PENDENTE: { label: "pendente", badge: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  CONFIRMADO: { label: "confirmado", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  REJEITADO: { label: "rejeitado", badge: "bg-rose-50 text-rose-700 ring-1 ring-rose-200" },
};

export const RODADA_META: Record<EstadoRodada, { label: string; badge: string }> = {
  SEM_AGENDA: { label: "sem agenda", badge: "bg-muted text-muted-foreground" },
  AGENDADA: { label: "agendada", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  ABERTA: { label: "claims abertos", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  ENCERRADA: { label: "encerrada", badge: "bg-muted text-muted-foreground" },
};

// ---------------------------------------------------------------------------
// Helpers puros
// ---------------------------------------------------------------------------

/** Ordem de prioridade entre claims: timestamp do servidor, depois `seq`. */
export function compararClaims(a: Claim, b: Claim): number {
  return a.criadoEm.localeCompare(b.criadoEm) || a.seq - b.seq;
}

export function estadoDaRodada(schedule: CegSchedule | undefined, agora: number): EstadoRodada {
  if (!schedule) return "SEM_AGENDA";
  if (schedule.fechaEm && agora >= Date.parse(schedule.fechaEm)) return "ENCERRADA";
  return agora >= Date.parse(schedule.abreEm) ? "ABERTA" : "AGENDADA";
}

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Itens citados numa mensagem de claim. Aceita o código solto ou com # ("07", "#a12",
 * "claim 3 e 5") e o nome completo do item ("pc jungwon"). Códigos numéricos também casam
 * sem zeros à esquerda ("7" → "07").
 */
export function itensCitados<T extends { codigo: string; nome: string }>(
  texto: string,
  itens: T[],
): T[] {
  const msg = normalizar(texto);
  const tokens = new Set(
    msg
      .split(/[^a-z0-9-]+/)
      .filter(Boolean)
      .flatMap((t) => (/^\d+$/.test(t) ? [t, String(Number(t))] : [t])),
  );
  return itens.filter((item) => {
    const codigo = normalizar(item.codigo);
    if (tokens.has(codigo) || (/^\d+$/.test(codigo) && tokens.has(String(Number(codigo))))) {
      return true;
    }
    const nome = normalizar(item.nome);
    return nome.length >= 3 && new RegExp(`(^|\\W)${escapeRegex(nome)}($|\\W)`).test(msg);
  });
}
