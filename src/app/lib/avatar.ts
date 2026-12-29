import type { IconeNome } from "../shared/icone-solido/icones.gerado";

/** Avatares prontos: `users.avatar_url` guarda o id. */
export interface AvatarPreset {
  id: string;
  icone: IconeNome;
  bg: string; // classes Tailwind do fundo e da cor do ícone
  ring: string; // classes Tailwind para o anel de seleção
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: "star", icone: "star", bg: "bg-amber-100 text-amber-500", ring: "ring-amber-400" },
  { id: "moon", icone: "moon", bg: "bg-indigo-100 text-indigo-500", ring: "ring-indigo-400" },
  { id: "flower", icone: "lotus", bg: "bg-pink-100 text-pink-500", ring: "ring-pink-400" },
  { id: "heart", icone: "like", bg: "bg-red-100 text-red-500", ring: "ring-red-400" },
  { id: "crystal", icone: "diamond-one", bg: "bg-sky-100 text-sky-500", ring: "ring-sky-400" },
];

/** "Bia Costa" → "BC"; "Bia" → "BI". */
export function iniciais(nome: string): string {
  const partes = nome.trim().replace(/^@/, "").split(/\s+/).filter(Boolean);
  const letras = partes.length > 1 ? partes[0][0] + partes[1][0] : (partes[0] ?? "?").slice(0, 2);
  return letras.toUpperCase();
}
