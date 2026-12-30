/**
 * Tags e busca, usadas pelas telas e pelo servidor. A equipe marca a CEG inteira ou só um item
 * (ex.: o grupo, em uma CEG mista); para quem procura, o item tem as próprias e as da CEG dele.
 */

export const MAX_TAGS = 10;
export const MAX_TAG = 30;

/** Sem acento e em minúsculas: "Álbum" e "album" são o mesmo texto. */
export const semAcento = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** "  #Stray   Kids " → "stray kids". */
export const normalizarTag = (s: string): string =>
  s
    .replace(/^[\s#]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** Junta listas sem repetir (acento não diferencia) e sem vazias. */
export function juntarTags(...listas: (readonly string[] | undefined)[]): string[] {
  const unicas = new Map<string, string>();
  for (const t of listas.flatMap((l) => l ?? []).map(normalizarTag)) {
    if (t && !unicas.has(semAcento(t))) unicas.set(semAcento(t), t);
  }
  return [...unicas.values()];
}

/** "bts, Stray Kids" → ["bts", "stray kids"]. */
export const lerTags = (texto: string): string[] => juntarTags(texto.split(","));

/** Tags em uso, das mais comuns para as menos. */
export function tagsEmUso(listas: (readonly string[] | undefined)[]): string[] {
  const vezes = new Map<string, { tag: string; n: number }>();
  for (const tag of listas.flatMap((l) => juntarTags(l))) {
    const v = vezes.get(semAcento(tag)) ?? { tag, n: 0 };
    v.n++;
    vezes.set(semAcento(tag), v);
  }
  return [...vezes.values()]
    .sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag, "pt-BR"))
    .map((v) => v.tag);
}

/** Tem todas as tags escolhidas. */
export function temTags(tags: readonly string[], escolhidas: readonly string[]): boolean {
  const minhas = new Set(tags.map(semAcento));
  return escolhidas.every((t) => minhas.has(semAcento(t)));
}

/** Cada palavra da busca aparece em algum dos textos. */
export function achou(busca: string, textos: (string | undefined)[]): boolean {
  const alvo = semAcento(textos.filter(Boolean).join(" "));
  return semAcento(busca)
    .split(/[\s#,]+/)
    .every((p) => alvo.includes(p));
}
