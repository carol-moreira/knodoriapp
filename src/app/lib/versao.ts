/** Uma aba aberta antes de uma publicação pede arquivos que não existem mais. */

const CHAVE = "knodori-recarregou";
const MAIN = /main-[A-Z0-9]+\.js/;

/** O site já tem outra versão? Em desenvolvimento, e sem rede, responde que não. */
async function temVersaoNova(): Promise<boolean> {
  const atual = MAIN.exec(
    document.querySelector<HTMLScriptElement>("script[src*=main-]")?.src ?? "",
  );
  if (!atual) return false;
  try {
    const r = await fetch("/", { cache: "no-store", signal: AbortSignal.timeout(5000) });
    const nova = r.ok ? MAIN.exec(await r.text()) : null;
    return !!nova && nova[0] !== atual[0];
  } catch {
    return false;
  }
}

/**
 * Se a aba está em uma versão antiga, abre `destino` na nova e devolve true. No máximo uma vez por
 * minuto: um erro que continua depois de recarregar precisa aparecer.
 */
export async function atualizarSeAntiga(destino: string): Promise<boolean> {
  try {
    if (Date.now() - Number(sessionStorage.getItem(CHAVE) ?? 0) < 60_000) return false;
    if (!(await temVersaoNova())) return false;
    sessionStorage.setItem(CHAVE, String(Date.now()));
  } catch {
    return false; // sem sessionStorage não dá para evitar recarregar sem parar
  }
  window.location.assign(destino);
  return true;
}
