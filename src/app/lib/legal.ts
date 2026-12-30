// ---------------------------------------------------------------------------
// Documentos legais: versões, aceite e dados de quem responde pela plataforma.
// Os textos ficam em legal-textos.ts.
// ---------------------------------------------------------------------------

/** TERMOS cobre os termos de uso e a política de privacidade; GOM é o termo de quem tem comunidade. */
export type DocumentoAceite = "TERMOS" | "GOM";

/**
 * Versão em vigor de cada documento. Mudou o texto de um jeito que afeta as pessoas? Troque a
 * data: o app pede o aceite de novo a todo mundo.
 */
export const VERSOES: Record<DocumentoAceite, string> = {
  TERMOS: "2026-12-31",
  GOM: "2026-12-28",
};

/**
 * Preencher antes de publicar. Enquanto houver um `null`, as páginas mostram "[a preencher]" e
 * uma faixa de rascunho.
 */
export const PLATAFORMA: Record<"responsavel" | "contato" | "guarda", string | null> = {
  /** Nome completo ou razão social, com CPF ou CNPJ. */
  responsavel: "Carolina Moreira",
  /** E-mail público para pedidos de privacidade. */
  contato: "knodoriapp@gmail.com",
  /** Prazo de guarda dos registros de pagamento. Ex.: "5 anos". Confirmar com a advogada. */
  guarda: "5 anos",
};

export const RASCUNHO = Object.values(PLATAFORMA).some((v) => !v);

/** Dias entre o pedido de exclusão da conta e a exclusão dos dados. Até lá dá para cancelar. */
export const DIAS_EXCLUSAO = 30;

/** Quando uma conta com o pedido feito em `pedidaEm` é apagada. */
export const dataExclusao = (pedidaEm: string): string =>
  new Date(Date.parse(pedidaEm) + DIAS_EXCLUSAO * 86_400_000).toISOString();

/** Por que a conta ainda não pode ser excluída. */
export interface SituacaoExclusao {
  pendencias: string[];
}

export interface DadosAceite {
  /** Versões que a pessoa viu e aceitou. */
  versoes: Partial<Record<DocumentoAceite, string>>;
  /** Só de quem ainda não informou. */
  nascimento?: string;
}
