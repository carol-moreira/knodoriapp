/**
 * Grupo de k-pop do item (tela e servidor). Não confundir com lib/grupos.ts, que são as cores dos
 * itens que só saem juntos.
 */

import { MAX_TAG, normalizarTag, semAcento } from "./tags";

/** As opções prontas; qualquer outro nome entra por "outros". */
export const GRUPOS_KPOP = ["stray kids", "bts"] as const;
/** Vale também como filtro, ao lado das tags: o mesmo limite. */
export const MAX_GRUPO_KPOP = MAX_TAG;

const chave = (s: string) => semAcento(s).replace(/[^\p{L}\p{N}]/gu, "");

/** "  BTS " → "bts"; "StrayKids" → "stray kids"; "New  Jeans" → "new jeans". */
export function normalizarGrupoKpop(s: string): string {
  const nome = normalizarTag(s);
  return GRUPOS_KPOP.find((g) => chave(g) === chave(nome)) ?? nome;
}

export const ehGrupoPronto = (s: string | null) => GRUPOS_KPOP.some((g) => g === s);

/** O que impede salvar ("" = "outros" sem o nome), ou null. */
export function erroGrupoKpop(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null;
  const nome = normalizarGrupoKpop(s);
  if (!nome) return "escreva o nome do grupo.";
  return nome.length > MAX_GRUPO_KPOP ? `o grupo tem até ${MAX_GRUPO_KPOP} letras.` : null;
}

/** Tags do item com o grupo junto: é por elas que se procura e filtra. */
export const tagsComGrupo = (i: { tags?: string[]; grupoKpop?: string }): string[] => [
  ...(i.grupoKpop ? [i.grupoKpop] : []),
  ...(i.tags ?? []),
];
