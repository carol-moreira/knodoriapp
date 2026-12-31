import type { IconeNome } from "../shared/icone-solido/icones.gerado";
import type { MercariStatus } from "./gom-types";

/** Pop-up animado que confirma uma ação (AvisosService.sucesso). */
export interface Sucesso {
  titulo: string;
  mensagem?: string;
  icone: IconeNome;
}

/** Etapas do pedido mercari que a GOM marca e a joiner recebe como aviso. */
export const SUCESSO_PEDIDO: Partial<Record<MercariStatus, Sucesso>> = {
  AGUARDANDO_PAGAMENTO: {
    titulo: "pedido confirmado",
    mensagem: "o aviso com o valor já foi enviado.",
    icone: "check-one",
  },
  PAGO: {
    titulo: "pagamento confirmado",
    mensagem: "o aviso já foi enviado.",
    icone: "success",
  },
  PEDIDO_FEITO: {
    titulo: "pedido feito",
    mensagem: "o aviso já foi enviado.",
    icone: "shopping-bag",
  },
  COMPRADO: {
    titulo: "compra confirmada",
    mensagem: "o proof já está disponível para joiner.",
    icone: "file-success",
  },
  NA_WAREHOUSE: {
    titulo: "chegou na warehouse",
    mensagem: "o aviso já foi enviado.",
    icone: "box",
  },
};

export const COMPROVANTE_ENVIADO: Sucesso = {
  titulo: "comprovante enviado",
  mensagem: "a equipe confere e te avisa.",
  icone: "bill",
};
