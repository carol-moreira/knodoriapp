/** Avatares prontos: `users.avatar_url` guarda o id. */
export interface AvatarPreset {
  id: string;
  emoji: string;
  bg: string; // classes Tailwind
  ring: string; // classes Tailwind para o anel de seleção
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: "cherry", emoji: "🍒", bg: "bg-rose-100", ring: "ring-rose-400" },
  { id: "star", emoji: "⭐", bg: "bg-amber-100", ring: "ring-amber-400" },
  { id: "moon", emoji: "🌙", bg: "bg-indigo-100", ring: "ring-indigo-400" },
  { id: "flower", emoji: "🌸", bg: "bg-pink-100", ring: "ring-pink-400" },
  { id: "heart", emoji: "💖", bg: "bg-red-100", ring: "ring-red-400" },
  { id: "crystal", emoji: "💎", bg: "bg-sky-100", ring: "ring-sky-400" },
];

/** "Bia Costa" → "BC"; "Bia" → "BI". */
export function iniciais(nome: string): string {
  const partes = nome.trim().replace(/^@/, "").split(/\s+/).filter(Boolean);
  const letras = partes.length > 1 ? partes[0][0] + partes[1][0] : (partes[0] ?? "?").slice(0, 2);
  return letras.toUpperCase();
}
