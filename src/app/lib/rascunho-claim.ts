import { itensCitados, type CegItem } from "./claims-types";

/** Tamanho máximo de uma mensagem do chat de claims (o servidor confere). */
const MAX_TEXTO = 1000;

/** O que escrever para o servidor reconhecer o item: o código ou, se ele tiver símbolos, o nome. */
const citar = (i: CegItem): string =>
  itensCitados(i.codigo, [{ codigo: i.codigo, nome: "" }]).length ? i.codigo : i.nome;

/** Mensagens que pedem os itens do rascunho: uma só, a não ser que passe do limite do chat. */
export function textosDoRascunho(itens: CegItem[]): string[] {
  const textos: string[] = [];
  for (const parte of itens.map(citar)) {
    const atual = textos.at(-1);
    if (atual !== undefined && atual.length + 2 + parte.length <= MAX_TEXTO) {
      textos[textos.length - 1] = `${atual}, ${parte}`;
    } else {
      textos.push(parte);
    }
  }
  return textos;
}

/** Itens separados em cada sala: id da CEG → ids dos itens, na ordem em que foram escolhidos. */
export type Rascunhos = Record<string, string[]>;

const chave = (contaId: string) => `knodori-rascunho-claims:${contaId}`;

/** Os rascunhos ficam só neste aparelho, separados por conta. */
export function lerRascunhos(contaId: string | undefined): Rascunhos {
  if (!contaId) return {};
  try {
    const lido: unknown = JSON.parse(localStorage.getItem(chave(contaId)) ?? "{}");
    if (!lido || typeof lido !== "object") return {};
    return Object.fromEntries(
      Object.entries(lido).filter(
        (e): e is [string, string[]] =>
          Array.isArray(e[1]) && e[1].every((id) => typeof id === "string"),
      ),
    );
  } catch {
    return {};
  }
}

export function gravarRascunhos(contaId: string, rascunhos: Rascunhos): void {
  try {
    if (Object.keys(rascunhos).length) {
      localStorage.setItem(chave(contaId), JSON.stringify(rascunhos));
    } else {
      localStorage.removeItem(chave(contaId));
    }
  } catch {
    // Sem armazenamento (aba privada): o rascunho vale enquanto o app estiver aberto
  }
}
