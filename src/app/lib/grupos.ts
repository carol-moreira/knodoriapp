/**
 * Grupos de itens que só saem juntos (tela e servidor). O item tem a cor do grupo e, em `saiCom`, as
 * cores que precisam sair com ele: basta um item de uma delas, na mesma CEG (ou entre os avulsos). É
 * um aviso para quem dá claim e para a equipe, que decide; não impede o claim.
 */

export const CORES_GRUPO = [
  "AZUL",
  "VERDE",
  "ROSA",
  "VERMELHO",
  "LARANJA",
  "AMARELO",
  "ROXO",
  "TURQUESA",
  "MARROM",
  "PRETO",
] as const;
export type CorGrupo = (typeof CORES_GRUPO)[number];

export const COR_META: Record<CorGrupo, { nome: string; hex: string }> = {
  AZUL: { nome: "azul", hex: "#2563eb" },
  VERDE: { nome: "verde", hex: "#16a34a" },
  ROSA: { nome: "rosa", hex: "#f472b6" },
  VERMELHO: { nome: "vermelho", hex: "#dc2626" },
  LARANJA: { nome: "laranja", hex: "#f97316" },
  AMARELO: { nome: "amarelo", hex: "#facc15" },
  ROXO: { nome: "roxo", hex: "#7c3aed" },
  TURQUESA: { nome: "turquesa", hex: "#22d3ee" },
  MARROM: { nome: "marrom", hex: "#92400e" },
  PRETO: { nome: "preto", hex: "#111827" },
};

export interface Grupo {
  cor: CorGrupo;
  /** Vazio: sai sozinho. */
  saiCom: CorGrupo[];
}

export const nomeDoGrupo = (g: Grupo) => `grupo ${COR_META[g.cor].nome}`;

/** "grupo verde ou amarelo" */
export const paresDoGrupo = (g: Grupo) =>
  `grupo ${g.saiCom.map((c) => COR_META[c].nome).join(" ou ")}`;

/** "o grupo azul só sai com grupo verde." */
export const regraDoGrupo = (g: Grupo) => `o ${nomeDoGrupo(g)} só sai com ${paresDoGrupo(g)}.`;

interface ComGrupo {
  grupo?: Grupo;
}

/** Grupos de `itens` que ainda não têm par em `todos`, sem repetir a mesma regra. */
export function gruposSemPar(itens: ComGrupo[], todos: ComGrupo[]): Grupo[] {
  const cores = new Set(todos.map((i) => i.grupo?.cor));
  const faltam = itens.flatMap(({ grupo }) =>
    grupo?.saiCom.length && !grupo.saiCom.some((c) => cores.has(c)) ? [grupo] : [],
  );
  return [...new Map(faltam.map((g) => [regraDoGrupo(g), g])).values()];
}
