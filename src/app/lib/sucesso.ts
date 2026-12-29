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
  PAGO: { titulo: "pagamento confirmado", mensagem: "a joiner já foi avisada.", icone: "success" },
  PEDIDO_FEITO: {
    titulo: "pedido feito",
    mensagem: "a joiner já foi avisada.",
    icone: "shopping-bag",
  },
  COMPRADO: {
    titulo: "compra confirmada",
    mensagem: "a joiner já pode ver o proof.",
    icone: "file-success",
  },
  NA_WAREHOUSE: {
    titulo: "chegou na warehouse",
    mensagem: "a joiner já foi avisada.",
    icone: "box",
  },
};

export const COMPROVANTE_ENVIADO: Sucesso = {
  titulo: "comprovante enviado",
  mensagem: "a GOM confere e te avisa.",
  icone: "bill",
};
