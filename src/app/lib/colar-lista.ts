/**
 * Lista de itens colada como texto: um item por linha (código, nome, valor e, se houver, categoria).
 * No banco de itens é sem o código, que o servidor gera; se a lista tiver um, ele é ignorado.
 */

import { lerTags } from "./tags";
import { ITEM_META, type ItemKey } from "./gom-types";

/** Limite do servidor por envio. */
export const MAX_ITENS_POR_VEZ = 300;
export const CATEGORIAS = Object.entries(ITEM_META) as [ItemKey, { label: string }][];

/** Linha da prévia. O valor fica como texto, do jeito que a pessoa digitou. */
export interface LinhaColada {
  codigo: string;
  nome: string;
  valor: string;
  categoria: ItemKey | "";
  /** Só de planilha: a coluna depois da categoria. */
  tags: string[];
  /** Categoria escrita na lista que não existe no app. */
  categoriaDesconhecida?: string;
}

/** "25", "25,90", "25.90", "1.250,00" e "R$ 25,90" → número; null se não for um valor. */
export function lerValor(texto: string): number | null {
  const t = texto.replace(/^\s*R\$/i, "").trim();
  let normal: string;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) normal = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d+([.,]\d{1,2})?$/.test(t)) normal = t.replace(",", ".");
  else return null;
  return Number(normal);
}

const simples = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const POR_NOME = new Map<string, ItemKey>(
  CATEGORIAS.flatMap(([key, { label }]) => [
    [simples(key), key],
    [simples(label), key],
    // Sem o parêntese: "adesivo (cartela)" também é "adesivo"
    [simples(label.replace(/\(.*\)/, "")), key],
  ]),
);

const lerCategoria = (texto: string) => POR_NOME.get(simples(texto));

const VALOR = String.raw`(?:R\$\s*)?\d[\d.]*(?:,\d{1,2})?`;
/** "01, pc Jimin, 25,90" ou "01 pc Jimin R$ 25,90": o valor é o que está no fim da linha. */
const VALOR_NO_FIM = new RegExp(String.raw`^(.*?)(?:\s*,\s*|\s+[-–—]\s+|\s+)(${VALOR})$`, "i");

function lerLinha(texto: string, semCodigo: boolean): LinhaColada {
  // Tabulação (planilha), ponto e vírgula ou barra separam as colunas sem dúvida
  const separador = ["\t", ";", "|"].find((s) => texto.includes(s));
  if (separador) {
    const colunas = texto.split(separador).map((c) => c.trim());
    // Sem código, o valor é a segunda coluna; se for a terceira, a primeira é um código
    const temCodigo = lerValor(colunas[1] ?? "") === null && lerValor(colunas[2] ?? "") !== null;
    if (semCodigo && !temCodigo) colunas.unshift("");
    const [codigo = "", nome = "", valor = "", escrita = "", ...resto] = colunas;
    const categoria = lerCategoria(escrita);
    return {
      codigo: semCodigo ? "" : codigo.replace(/^#/, ""),
      nome,
      valor,
      categoria: categoria ?? "",
      tags: lerTags(resto.join(",")),
      categoriaDesconhecida: escrita && !categoria ? escrita : undefined,
    };
  }

  // A vírgula também separa os centavos: lê de trás para a frente
  let linha = texto;
  let categoria: ItemKey | "" = "";
  let categoriaDesconhecida: string | undefined;
  const ultima = /^(.*\d)\s*,\s*([^\d,][^,]*)$/.exec(linha);
  if (ultima && VALOR_NO_FIM.test(ultima[1])) {
    linha = ultima[1];
    categoria = lerCategoria(ultima[2]) ?? "";
    if (!categoria) categoriaDesconhecida = ultima[2].trim();
  }
  const comValor = VALOR_NO_FIM.exec(linha);
  const inicio = comValor ? comValor[1] : linha;
  const [, codigo = "", nome = ""] = semCodigo
    ? ["", "", inicio.replace(/^#?\d+\s*,\s*(?=\S)/, "")]
    : (/^#?([^\s,]*)(?:\s*,\s*|\s+[-–—]\s+|\s+)?(.*)$/.exec(inicio) ?? []);
  return {
    codigo,
    nome: nome.replace(/[\s,–—-]+$/, "").trim(),
    valor: comValor?.[2] ?? "",
    categoria,
    tags: [],
    categoriaDesconhecida,
  };
}

/** Uma linha por item; pula as vazias e o cabeçalho de planilha. */
export function lerLista(texto: string, semCodigo = false): LinhaColada[] {
  const linhas = texto
    .split(/\r?\n/)
    .filter((l) => l.trim())
    // Coluna vazia no começo ou no meio importa; só o fim da linha é aparado
    .map((l) => lerLinha(l.replace(/\s+$/, "").replace(/^ +/, ""), semCodigo));
  const [primeira] = linhas;
  const cabecalho =
    primeira &&
    lerValor(primeira.valor) === null &&
    (semCodigo
      ? /^(codigo|item|nome|descricao|nome descricao)$/.test(simples(primeira.nome))
      : simples(primeira.codigo) === "codigo");
  return cabecalho ? linhas.slice(1) : linhas;
}

/** O que falta corrigir em cada linha (null = pronta). `existentes`: códigos já usados na CEG. */
export function errosDaLista(
  linhas: LinhaColada[],
  existentes: string[],
  semCodigo = false,
): (string | null)[] {
  const usados = new Set(existentes.map((c) => c.trim().toLowerCase()));
  const vezes = new Map<string, number>();
  for (const l of linhas) {
    const c = l.codigo.trim().toLowerCase();
    vezes.set(c, (vezes.get(c) ?? 0) + 1);
  }
  return linhas.map((l) => {
    const codigo = l.codigo.trim();
    const valor = lerValor(l.valor);
    if (!semCodigo) {
      if (!codigo) return "falta o código.";
      if (/\s/.test(codigo)) return "o código não pode ter espaços.";
      if (codigo.length > 20) return "código longo demais (até 20 caracteres).";
      if (usados.has(codigo.toLowerCase())) return `o código ${codigo} já existe nesta CEG.`;
      if (vezes.get(codigo.toLowerCase())! > 1) return `o código ${codigo} está repetido na lista.`;
    }
    if (!l.nome.trim()) return "falta o nome.";
    if (l.nome.trim().length > 200) return "nome longo demais (até 200 caracteres).";
    if (!l.valor.trim()) return "falta o valor.";
    if (valor === null) return "valor não reconhecido. use 25 ou 25,90.";
    if (valor <= 0) return "o valor precisa ser maior que zero.";
    if (valor > 1_000_000) return "valor alto demais.";
    if (l.categoriaDesconhecida) {
      return `categoria “${l.categoriaDesconhecida}” não existe. escolha uma na lista.`;
    }
    return null;
  });
}
