/**
 * Banco de itens da comunidade.
 *
 * A GOM cadastra os itens um a um (o que ela tem em mãos ou vai vender) e depois atrela cada um a
 * uma CEG. Atrelar cria o CegItem da CEG (com o código do claim e o valor daquela CEG) apontando
 * para o item do banco por `CegItem.bancoId`. O vínculo não é gravado no item do banco: ele é
 * derivado dos CegItems (ClaimsService.itemDoBanco), então não há duas fontes de verdade.
 *
 * Cada item do banco é uma unidade: fica em no máximo uma CEG por vez. Tirar o item da CEG (só
 * enquanto está disponível, sem claims) devolve ele ao banco.
 *
 * Livre e com `naVitrine`, o item também é vendido direto na vitrine (item avulso). No primeiro claim
 * ele entra na CEG interna de avulsos da comunidade (server/avulsos.ts).
 *
 * Códigos:
 *   ItemBanco.codigo  "ITM-0001"  único na comunidade, gerado no cadastro, não muda
 *   CegGOM.codigo     "CEG-001"   único na comunidade, gerado na criação, não muda
 *   CegItem.codigo    "07"        código do claim, único dentro da CEG (a joiner digita no chat)
 *   `id` de cada entidade é a chave interna (API/banco de dados) e não aparece na interface.
 */

import type { Autoria } from "./autoria";
import type { AvulsoStatus } from "./ceg-status";
import type { ItemKey } from "./gom-types";
import type { Grupo } from "./grupos";
import type { Imagem } from "./imagem-types";

export interface ItemBanco {
  id: string;
  /** "ITM-0001" — gerado no cadastro, único na comunidade. */
  codigo: string;
  comunidadeId: string;
  nome: string;
  /** Valor base em BRL (sugestão ao atrelar; cada CEG pode cobrar outro). */
  valor: number;
  /** Valor antes do desconto; só existe com desconto. */
  valorCheio?: number;
  categoria?: ItemKey;
  notas?: string;
  /** Fotos (proof), opcionais. Acompanham o item na CEG e na vitrine. */
  fotos?: Imagem[];
  /** Livre, aparece na vitrine como item avulso e aceita claim. */
  naVitrine: boolean;
  /** Status como item avulso; em uma CEG, vale o dela. */
  etapa: AvulsoStatus;
  /** Para busca e filtro; acompanham o item na CEG e na vitrine. */
  tags: string[];
  /** Grupo que só sai com outros, se tiver. */
  grupo?: Grupo;
  /** Grupo de k-pop (lib/grupos-kpop.ts). */
  grupoKpop?: string;
  criadoEm: string; // ISO
  /** Cadastro ou última edição, e quem fez. */
  atualizadoPor?: Autoria;
}

export interface NovoItemBanco {
  nome: string;
  valor: number;
  /** % sobre o `valor`; 0 tira. */
  desconto?: number;
  categoria?: ItemKey;
  notas?: string;
  naVitrine: boolean;
  etapa?: AvulsoStatus;
  tags?: string[];
  /** null tira; ausente, fica como está. */
  grupo?: Grupo | null;
  /** Grupo de k-pop: null tira; ausente, fica como está. */
  grupoKpop?: string | null;
}

/** Uma ação sobre vários itens. Com `cegId`, o valor é o daquela CEG, e não o do banco. */
export type AcaoEmMassa =
  | { acao: "TIRAR" }
  | { acao: "EXCLUIR" }
  | { acao: "VALOR"; valor: number }
  | { acao: "DESCONTO"; desconto: number }
  | { acao: "CATEGORIA"; categoria: ItemKey | null }
  | { acao: "GRUPO"; grupo: Grupo | null }
  | { acao: "GRUPO_KPOP"; grupoKpop: string | null }
  | { acao: "TAGS"; tags: string[] };

export interface ResultadoEmMassa {
  feitos: number;
  /** Itens que ficaram como estavam, e por quê. */
  ignorados: { codigo: string; motivo: string }[];
}

// ---------------------------------------------------------------------------
// Helpers puros
// ---------------------------------------------------------------------------

/**
 * Próximo código sequencial com prefixo: ("ITM", ["ITM-0001", "ITM-0007"], 4) → "ITM-0008".
 * Usa o maior número já existente (não a contagem), então excluir não gera código repetido.
 */
export function proximoCodigo(prefixo: string, existentes: string[], digitos: number): string {
  const re = new RegExp(`^${prefixo}-(\\d+)$`, "i");
  const max = Math.max(0, ...existentes.map((c) => Number(re.exec(c)?.[1] ?? 0)));
  return `${prefixo}-${String(max + 1).padStart(digitos, "0")}`;
}

/**
 * Sugestões de código de claim para `qtd` itens novos numa CEG, sem colidir com os já usados.
 * Segue o padrão numérico da CEG ("01", "02"…); códigos alfanuméricos são só pulados.
 */
export function sugerirCodigosClaim(usados: string[], qtd: number): string[] {
  const ocupados = new Set(usados.map((c) => c.toLowerCase()));
  const numericos = usados.filter((c) => /^\d+$/.test(c)).map(Number);
  const largura = Math.max(2, ...usados.filter((c) => /^\d+$/.test(c)).map((c) => c.length));
  const sugestoes: string[] = [];
  let n = Math.max(0, ...numericos);
  while (sugestoes.length < qtd) {
    const codigo = String(++n).padStart(largura, "0");
    if (!ocupados.has(codigo)) sugestoes.push(codigo);
  }
  return sugestoes;
}
