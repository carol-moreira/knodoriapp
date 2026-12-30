/** Desconto de um item, em % inteiro (tela e servidor). O valor cobrado é sempre o já reduzido. */

export const MAX_DESCONTO = 99;

/** Valor em centavos depois do desconto. */
export const comDesconto = (cents: number, desconto: number): number =>
  desconto > 0 ? Math.max(1, Math.round((cents * (100 - desconto)) / 100)) : cents;

/** Desconto de quem custava `cheio` e agora custa `valor`; 0 = sem desconto. */
export const descontoDe = (valor: number, cheio?: number | null): number =>
  cheio && cheio > valor
    ? Math.min(MAX_DESCONTO, Math.max(1, Math.round((1 - valor / cheio) * 100)))
    : 0;
