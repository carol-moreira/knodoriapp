import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";
// ---------------------------------------------------------------------------
// Repasse de claim — tipos (sem estado).
// O estado vive em RepassesService (src/app/services/repasses.service.ts).
//
// Regras:
//  - vale para pedido mercari, item de CEG e avulso;
//  - só a joiner dona do item pode repassar, e só o que já está pago e fora de um envio;
//  - a remetente informa o @ da destinatária (da mesma comunidade), confirma que
//    já pagou o item e anexa o comprovante do pix que recebeu da destinatária;
//  - a GOM confirma o repasse → a dona do item passa a ser a destinatária;
//  - enquanto está pendente, a GOM pode recusar (com motivo) e quem pediu pode cancelar:
//    o item continua com quem pediu e fica livre de novo.
// ---------------------------------------------------------------------------

export type RepasseStatus = "PENDENTE" | "CONFIRMADO" | "RECUSADO" | "CANCELADO";

/** Joiner que recebe o repasse. */
export interface JoinerCadastro {
  id: string;
  nome: string;
  username: string;
}

export interface SolicitacaoRepasse {
  id: string;
  cegId: string;
  cegNome: string;
  /** Pedido mercari ou item de CEG repassado. */
  refId?: string;
  itemDescricao: string;
  valorBrl: number;
  remetente: { id: string; nome: string; username: string };
  destinatario: JoinerCadastro;
  /** A remetente declarou que já pagou o item. */
  pagamentoConfirmado: true;
  /** Comprovante do pagamento da destinatária para a remetente (a GOM confere antes de repassar). */
  comprovante?: Comprovante;
  observacao?: string;
  status: RepasseStatus;
  dataSolicitacao: string; // ISO
  /** Por que a equipe recusou. */
  motivo?: string;
  decididoEm?: string; // ISO
  /** Quem confirmou, recusou ou cancelou. */
  decididoPor?: Autoria;
}

export const REPASSE_STATUS_META: Record<RepasseStatus, { label: string; cls: string }> = {
  PENDENTE: { label: "pendente", cls: "bg-amber-50 text-amber-700 ring-1 ring-amber-200" },
  CONFIRMADO: { label: "confirmado", cls: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  RECUSADO: { label: "recusado", cls: "bg-rose-50 text-rose-700 ring-1 ring-rose-200" },
  CANCELADO: { label: "cancelado", cls: "bg-muted text-muted-foreground ring-1 ring-border" },
};
