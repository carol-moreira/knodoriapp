/**
 * Origem de uma CEG: de onde vêm os itens. A moeda é consequência dela e nunca é escolhida.
 * Única tabela origem → país → moeda, usada pelas telas e pelo servidor.
 */

export type Origem = "INTER" | "NACIONAL";
export type Pais = "INA" | "JP" | "KR" | "CH" | "PH";
/** USD só aparece em CEGs antigas, sem país, até alguém editar. */
export type Moeda = "IDR" | "JPY" | "KRW" | "CNY" | "PHP" | "BRL" | "USD";

export const ORIGENS: Record<Origem, string> = { INTER: "inter", NACIONAL: "nacional" };

export const PAISES: Record<Pais, { nome: string; moeda: Moeda }> = {
  INA: { nome: "Indonésia", moeda: "IDR" },
  JP: { nome: "Japão", moeda: "JPY" },
  KR: { nome: "Coreia do Sul", moeda: "KRW" },
  CH: { nome: "China", moeda: "CNY" },
  PH: { nome: "Filipinas", moeda: "PHP" },
};

/** Moeda da origem; undefined se for inter sem país (combinação inválida). */
export function moedaDaOrigem(origem: Origem, pais?: Pais | null): Moeda | undefined {
  return origem === "NACIONAL" ? "BRL" : pais ? PAISES[pais].moeda : undefined;
}

/** "inter · JP · JPY" ou "nacional · BRL". */
export function rotuloOrigem(c: { origem: Origem; pais?: Pais; moeda: Moeda }): string {
  return [ORIGENS[c.origem], c.pais, c.moeda].filter(Boolean).join(" · ");
}
