import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Tira o emoji do fim dos avisos gravados antes de o app trocar emojis por ícones. */
export function semEmojiFinal(texto: string): string {
  return texto.replace(
    /(?:\s|\uFE0F|\p{Extended_Pictographic}|\p{Regional_Indicator}|[✦✓])+$/u,
    "",
  );
}
