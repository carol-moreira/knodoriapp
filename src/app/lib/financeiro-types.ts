/** Débitos, cobranças, extrato da joiner e resumo financeiro da GOM (tipos + textos puros). */

import type { Autoria } from "./autoria";
import type { Comprovante } from "./comprovante";

/** O que falta pagar: item (pedido ou claim), frete (CEG ou envio), taxas da CEG ou taxa de atraso. */
export type TipoDebito = "ITEM" | "FRETE" | "TAXA" | "ATRASO";

export interface Debito {
  /** `item:<pedido>`, `claim:<item>`, `frete:<cobrança>`, `taxa:<cobrança>`, `envio:<envio>` ou `atraso:<contexto>:<registro>`. */
  id: string;
  tipo: TipoDebito;
  descricao: string;
  /** Vazio no frete nacional, combinado com a equipe fora do app. Fica fora das somas. */
  valor?: number;
  desde: string; // ISO
}

/** Contexto do comprovante (server/comprovantes.ts) que paga uma pendência. */
export type ContextoPagamento = "PEDIDO_MERCARI" | "CEG_ITEM" | "COBRANCA_CAIXA" | "ENVIO";

/** O que a joiner tem a pagar. Frete, taxas e atraso do mesmo registro são um pagamento só. */
export interface Pendencia extends Debito {
  /** Quanto do valor é taxa de atraso. */
  atraso?: number;
  /** Último dia para pagar, AAAA-MM-DD. */
  vence?: string;
  pagar: { contexto: ContextoPagamento; refId: string };
  /** Já enviados, esperando a equipe conferir. */
  comprovantes: Comprovante[];
}

/** Itens de CEG e avulsos por pagamento em grupo. */
export const MAX_ITENS_POR_PAGAMENTO = 100;

/** POST /api/pagamentos: itens ganhos em claims pagos de uma vez. */
export interface PagamentoJunto {
  comunidade: string;
  totalCents: number;
  itens: { id: string; descricao: string; valorCents: number }[];
  /** Código copia e cola com o valor; vazio se a equipe não cadastrou a chave. */
  pix?: { codigo: string; nome: string };
  /** Totais no cartão, já com a taxa. */
  cartao: { parcelas: number; totalCents: number; parcelaCents: number }[];
  /** WhatsApp da equipe no formato do wa.me, para combinar o cartão. */
  whatsapp?: string;
}

/** Pedido de pagamento no cartão que a joiner manda para a equipe. */
export function textoCartao(
  p: PagamentoJunto,
  parcelas: number,
  quem: { nome: string; username: string },
): string {
  const opcao = p.cartao.find((o) => o.parcelas === parcelas)!;
  // O link do WhatsApp tem limite de tamanho
  const mostrados = p.itens.slice(0, 25);
  const resto = p.itens.length - mostrados.length;
  return [
    `oi! quero pagar no cartão o que ganhei em claims na ${p.comunidade}:`,
    "",
    ...mostrados.map((i) => `• ${i.descricao}: ${brl(i.valorCents / 100)}`),
    ...(resto > 0 ? [`• e mais ${resto} ${resto === 1 ? "item" : "itens"}`] : []),
    "",
    `total dos itens: ${brl(p.totalCents / 100)}`,
    `no cartão: ${parcelas}x de ${brl(opcao.parcelaCents / 100)} (total ${brl(opcao.totalCents / 100)})`,
    "",
    `${quem.nome} (${quem.username})`,
  ].join("\n");
}

export interface Cobranca {
  id: string;
  valor: number;
  data: string; // ISO
  /** Quem enviou a cobrança. */
  por?: Autoria;
}

export interface Devedor {
  joinerId: string;
  nome: string;
  username: string;
  avatarUrl?: string;
  telefone?: string;
  /** Aceitou receber avisos de pagamento no WhatsApp e tem um número válido. */
  whatsapp: boolean;
  debitos: Debito[];
  total: number;
  ultimaCobranca?: Cobranca;
}

/** Joiners por chamada de POST /api/cobrancas/disparo (a tela divide em partes). */
export const MAX_POR_DISPARO = 10;

/**
 * Como cada joiner foi avisada. APP: só a notificação. WHATSAPP: também no privado, pela API.
 * MANUAL: aceitou o privado, mas a GOM precisa abrir a conversa. PULADA: nada foi enviado.
 */
export interface ResultadoDisparo {
  joinerId: string;
  canal: "APP" | "WHATSAPP" | "MANUAL" | "PULADA";
  motivo?: string;
}

/** Totais da comunidade, somados dos registros pagos e em aberto. */
export interface ResumoGom {
  recebidoItens: number;
  recebidoFretes: number;
  aReceberItens: number;
  aReceberFretes: number;
  cegsAbertas: number;
}

export interface CompraExtrato {
  id: string;
  descricao: string;
  valor: number;
  data: string; // ISO
  formaPagamento: "pix" | "cartao";
  parcelas: number;
  gomUsername: string;
  rastreio?: string;
  entregue: boolean;
}

export interface FreteExtrato {
  id: string;
  descricao: string;
  /** Vazio no frete nacional combinado fora do app. */
  valor?: number;
  data: string; // ISO
  pago: boolean;
}

/** GET /api/extrato */
export interface Extrato {
  /** Compras pagas (pedidos mercari e claims). */
  compras: CompraExtrato[];
  /** Tudo o que falta pagar. */
  pendencias: Pendencia[];
  /** Fretes internacionais (com taxas) e nacionais. */
  fretes: FreteExtrato[];
  /** Taxa de atraso da comunidade, por extenso; vazio se ela não cobra. */
  regraAtraso?: string;
}

export const TIPO_DEBITO_META: Record<TipoDebito, { label: string; badge: string }> = {
  ITEM: { label: "item", badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200" },
  FRETE: { label: "frete", badge: "bg-sky-50 text-sky-700 ring-1 ring-sky-200" },
  TAXA: { label: "taxa", badge: "bg-violet-50 text-violet-700 ring-1 ring-violet-200" },
  ATRASO: { label: "atraso", badge: "bg-red-50 text-red-700 ring-1 ring-red-200" },
};

export function brl(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** O que aparece no lugar do valor do frete nacional. */
export const VALOR_COMBINADO = "valor combinado com a equipe";

export const somaDebitos = (debitos: { valor?: number }[]) =>
  debitos.reduce((t, d) => t + Math.round((d.valor ?? 0) * 100), 0) / 100;

/** "R$ 30,00", "R$ 30,00 + frete combinado" ou, só com frete nacional, "frete combinado". */
export function textoTotal(debitos: { valor?: number }[]): string {
  const total = somaDebitos(debitos);
  if (debitos.every((d) => d.valor !== undefined)) return brl(total);
  return total > 0 ? `${brl(total)} + frete combinado` : "frete combinado";
}

/** "(11) 98765-4321" → "5511987654321" (formato do wa.me). */
export function telefoneWhatsApp(telefone: string): string | null {
  const digitos = telefone.replace(/\D/g, "");
  if (digitos.length < 10) return null;
  return digitos.startsWith("55") && digitos.length >= 12 ? digitos : `55${digitos}`;
}

/** Variáveis da mensagem pronta "cobranca", com os débitos selecionados. */
export const valoresDaCobranca = (devedor: Devedor, debitos: Debito[]) => ({
  nome: devedor.nome.split(" ")[0],
  itens: debitos
    .map((d) => `• ${d.descricao} — ${d.valor === undefined ? VALOR_COMBINADO : brl(d.valor)}`)
    .join("\n"),
  total: textoTotal(debitos),
});
