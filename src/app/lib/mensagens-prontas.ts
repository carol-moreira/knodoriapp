/**
 * Mensagens prontas para joiners: texto padrão, variáveis e quando cada uma sai. A equipe
 * personaliza em Ajustes da comunidade › mensagens; o servidor (avisos do app) e a tela (WhatsApp) montam o
 * texto com a mesma função.
 */

import type { Autoria } from "./autoria";

export type GrupoMensagem =
  "ENVIADAS" | "PAGAMENTOS" | "COMPRAS" | "VITRINE" | "CAIXAS" | "ENVIOS" | "ENTRADA";

interface Modelo {
  grupo: GrupoMensagem;
  titulo: string;
  quando: string;
  /** Variáveis próprias da mensagem, com um exemplo para a prévia. */
  variaveis: Record<string, string>;
  /** Variáveis que fazem falta se saírem do texto (só um lembrete na tela). */
  importantes?: readonly string[];
  padrao: string;
}

export const MENSAGEM_MAX = 1000;

/** Valem em todas as mensagens. */
export const VARIAVEIS_COMUNS = { comunidade: "sua comunidade", equipe: "@seuperfil" };

export const MODELOS = {
  cobranca: {
    grupo: "ENVIADAS",
    titulo: "cobrança no WhatsApp",
    quando: "em membros, ao cobrar ou avisar que o pagamento está liberado.",
    variaveis: {
      nome: "Bia",
      itens: "• photocard — R$ 45,00\n• frete nacional — valor combinado com a equipe",
      total: "R$ 45,00 + frete combinado",
    },
    importantes: ["itens", "total"],
    padrao:
      "oi, {nome}! tudo bem?\n" +
      "passando pra lembrar do que está em aberto na KNODORI:\n\n" +
      "{itens}\n\n" +
      "total: {total}\n\n" +
      "qualquer dúvida é só me chamar por aqui ou pelo app. valeu!\n" +
      "— {equipe}",
  },
  grupo: {
    grupo: "ENVIADAS",
    titulo: "aviso para os grupos",
    quando: "depois de avisar joiners no financeiro, para colar nos grupos do WhatsApp.",
    variaveis: { link: "https://knodori.app/financeiro" },
    importantes: ["link"],
    padrao:
      "*pagamento liberado* · {comunidade}\n\n" +
      "oi, pessoal! os pagamentos em aberto já estão no app. entre em financeiro, faça o pix e " +
      "anexe o comprovante por lá:\n{link}\n\nqualquer dúvida é só chamar. valeu!",
  },
  opcoes_frete: {
    grupo: "ENVIADAS",
    titulo: "opções de frete no WhatsApp",
    quando: "em envios, no botão WhatsApp do pacote embalado. o print vai em seguida.",
    variaveis: { nome: "Bia" },
    padrao: "oi, {nome}! seu pacote está embalado. seguem as opções de frete:",
  },
  liberar_pagamento: {
    grupo: "ENVIADAS",
    titulo: "comunicado de pagamento",
    quando: "em financeiro, ao liberar o pagamento de um pedido. dá para ajustar antes de enviar.",
    variaveis: { nome: "Bia", itens: "2× photocard", valor: "R$ 45,00", pagamento: "PIX" },
    padrao:
      "olá, {nome}!\n\n" +
      "seu pedido ({itens}) no valor de {valor} via {pagamento} foi liberado!\n\n" +
      "agradecemos a confiança.\n— {comunidade}",
  },

  aviso_cobranca: {
    grupo: "PAGAMENTOS",
    titulo: "pagamento pendente",
    quando: "quando a equipe registra uma cobrança.",
    variaveis: { total: "R$ 45,00", itens: "photocard, frete nacional" },
    importantes: ["total"],
    padrao: "{equipe} enviou uma cobrança ({total}): {itens}.",
  },
  aviso_liberado: {
    grupo: "PAGAMENTOS",
    titulo: "pagamento liberado",
    quando: "quando a equipe avisa várias pessoas de uma vez.",
    variaveis: { total: "R$ 45,00" },
    importantes: ["total"],
    padrao: "{comunidade}: {total} em aberto. confira os itens e anexe o comprovante.",
  },
  pagamento_pedido: {
    grupo: "PAGAMENTOS",
    titulo: "pagamento de pedido mercari confirmado",
    quando: "quando o pedido é marcado como pago na fila.",
    variaveis: { itens: "2× photocard", valor: "R$ 45,00" },
    padrao: "a equipe conferiu o pagamento de {itens} ({valor}).",
  },
  pagamento_item: {
    grupo: "PAGAMENTOS",
    titulo: "pagamento de item confirmado",
    quando: "quando um item de CEG ou avulso é marcado como pago.",
    variaveis: { item: "01 (photocard)" },
    padrao: "o pagamento do {item} foi conferido por {equipe}.",
  },
  pagamento_desfeito: {
    grupo: "PAGAMENTOS",
    titulo: "pagamento de item desfeito",
    quando: "quando a equipe desfaz a confirmação do pagamento de um item.",
    variaveis: { item: "01 (photocard)" },
    importantes: ["item"],
    padrao:
      "{equipe} desfez a confirmação do pagamento do {item}, que voltou a ficar em aberto. seu comprovante continua guardado. se tiver dúvida, fale com a equipe.",
  },

  claim_confirmado: {
    grupo: "COMPRAS",
    titulo: "claim confirmado",
    quando: "quando a equipe confirma o claim.",
    variaveis: { item: "01 (photocard)" },
    padrao: "seu claim do {item} foi confirmado por {equipe}. pague em minhas compras.",
  },
  claim_rejeitado: {
    grupo: "COMPRAS",
    titulo: "claim rejeitado",
    quando: "quando a equipe rejeita o claim. o motivo, se houver, vai no fim.",
    variaveis: { item: "01 (photocard)" },
    padrao: "seu claim do {item} foi rejeitado por {equipe}.",
  },
  claim_outra_pessoa: {
    grupo: "COMPRAS",
    titulo: "item foi para outra pessoa",
    quando: "para quem estava na fila de um item confirmado.",
    variaveis: { item: "01 (photocard)" },
    padrao: "o {item} foi confirmado para outra pessoa da fila. :(",
  },
  pedido_confirmado: {
    grupo: "COMPRAS",
    titulo: "pedido mercari confirmado",
    quando: "quando a equipe confirma o pedido na fila e libera o pagamento.",
    variaveis: { itens: "2× photocard", valor: "R$ 45,00" },
    importantes: ["itens", "valor"],
    padrao:
      "a equipe confirmou seu pedido: {itens}, por {valor}. o pagamento está liberado em minhas compras.",
  },
  pedido_feito: {
    grupo: "COMPRAS",
    titulo: "pedido mercari feito",
    quando: "quando o pedido passa para “pedido feito”.",
    variaveis: { itens: "2× photocard" },
    padrao:
      "a equipe fez a compra de {itens} com a proxy. assim que a compra for confirmada você recebe o proof.",
  },
  compra_confirmada: {
    grupo: "COMPRAS",
    titulo: "compra confirmada",
    quando: "quando a equipe confirma a compra com o proof.",
    variaveis: { itens: "2× photocard", caixa: "caixa mercari 3" },
    padrao:
      "a compra de {itens} foi confirmada e o proof já está disponível. seu pedido entrou na {caixa}.",
  },
  na_warehouse: {
    grupo: "COMPRAS",
    titulo: "chegou na warehouse",
    quando: "quando o pedido passa para “na warehouse”.",
    variaveis: { itens: "2× photocard", caixa: "caixa mercari 3" },
    padrao: "{itens} chegou na warehouse e está aguardando o fechamento da {caixa}.",
  },

  vitrine_novos: {
    grupo: "VITRINE",
    titulo: "itens novos na vitrine",
    quando: "quando itens passam a aparecer na vitrine, avulsos ou em uma CEG aberta.",
    variaveis: { itens: "photocard karina, álbum armageddon e mais 10" },
    padrao: "{itens}. veja na vitrine da {comunidade}.",
  },
  vitrine_sale: {
    grupo: "VITRINE",
    titulo: "itens em SALE",
    quando: "quando itens da vitrine ganham desconto ou o desconto aumenta.",
    variaveis: { itens: "photocard karina, álbum armageddon e mais 10", desconto: "até 30%" },
    padrao: "{itens}, com {desconto} de desconto. veja na vitrine da {comunidade}.",
  },

  caixa_fechada: {
    grupo: "CAIXAS",
    titulo: "caixa fechada",
    quando: "quando a caixa mercari é fechada.",
    variaveis: { caixa: "caixa mercari 3" },
    padrao:
      "a {caixa} foi fechada e vai sair da warehouse. em breve você recebe a cobrança do frete internacional e das taxas.",
  },
  caixa_cobranca: {
    grupo: "CAIXAS",
    titulo: "frete e taxas da CEG",
    quando: "quando a equipe cobra o frete e as taxas de uma CEG ou caixa.",
    variaveis: {
      caixa: "caixa mercari 3",
      total: "R$ 38,00",
      frete: "R$ 30,00",
      taxas: "R$ 8,00",
      itens: "2× photocard, 1× álbum",
      prazo: "15/01",
    },
    importantes: ["total", "prazo"],
    padrao:
      "cobrança da {caixa}: {total} (frete {frete} + taxas {taxas}), por {itens}. pague até {prazo}.",
  },
  caixa_cobranca_cancelada: {
    grupo: "CAIXAS",
    titulo: "cobrança cancelada",
    quando: "quando a equipe cancela uma cobrança de frete e taxas.",
    variaveis: { caixa: "caixa mercari 3" },
    padrao: "{equipe} cancelou a cobrança de frete e taxas da {caixa}. não precisa pagar.",
  },
  caixa_paga: {
    grupo: "CAIXAS",
    titulo: "frete e taxas confirmados",
    quando: "quando a equipe confere o pagamento do frete e das taxas.",
    variaveis: { caixa: "caixa mercari 3" },
    padrao: "{equipe} conferiu o pagamento do frete e das taxas da {caixa}.",
  },
  caixa_pagamento_desfeito: {
    grupo: "CAIXAS",
    titulo: "pagamento de frete e taxas desfeito",
    quando: "quando a equipe desfaz a confirmação do frete e das taxas.",
    variaveis: { caixa: "caixa mercari 3" },
    importantes: ["caixa"],
    padrao:
      "{equipe} desfez a confirmação do frete e das taxas da {caixa}, que voltaram a ficar em aberto. seu comprovante continua guardado. se tiver dúvida, fale com a equipe.",
  },
  status_corrigido: {
    grupo: "CAIXAS",
    titulo: "correção de status",
    quando: "quando a equipe volta o status de uma CEG ou a etapa de uma caixa mercari.",
    variaveis: { ceg: "caixa mercari 3", status: "caixa fechada" },
    importantes: ["ceg", "status"],
    padrao: "correção: o status da {ceg} voltou para “{status}”. o aviso anterior não vale mais.",
  },
  caixa_chegou: {
    grupo: "CAIXAS",
    titulo: "caixa chegou no Brasil",
    quando: "quando a caixa chega na comunidade.",
    variaveis: { caixa: "caixa mercari 3" },
    padrao:
      "a caixa passou pela alfândega e está com a equipe. o envio nacional é liberado em breve.",
  },
  caixa_liberada: {
    grupo: "CAIXAS",
    titulo: "envio nacional liberado",
    quando: "quando a equipe libera o envio dos itens da caixa.",
    variaveis: { caixa: "caixa mercari 3" },
    padrao:
      "seus itens da {caixa} chegaram na comunidade! já pode solicitar o envio nacional em minhas compras.",
  },

  envio_embalado: {
    grupo: "ENVIOS",
    titulo: "pacote embalado",
    quando: "quando o pacote é marcado como embalado.",
    variaveis: {},
    padrao: "{equipe} embalou seus itens e vai mandar as opções de frete.",
  },
  envio_opcoes: {
    grupo: "ENVIOS",
    titulo: "opções de frete enviadas",
    quando: "quando a equipe marca que mandou as opções.",
    variaveis: { prazo: "21/10, 18:00" },
    importantes: ["prazo"],
    padrao:
      "{equipe} mandou as opções de frete no chat ou no WhatsApp. pague a escolhida até {prazo} e anexe o comprovante.",
  },
  envio_frete_pago: {
    grupo: "ENVIOS",
    titulo: "frete pago",
    quando: "quando a equipe confere o pagamento do frete.",
    variaveis: {},
    padrao: "{equipe} conferiu o pagamento do frete. seu pacote vai ser postado.",
  },
  envio_postado: {
    grupo: "ENVIOS",
    titulo: "pacote a caminho",
    quando: "quando o pacote é postado.",
    variaveis: { rastreio: "AA123456785BR" },
    importantes: ["rastreio"],
    padrao: "{equipe} postou seu pacote. rastreio: {rastreio}",
  },
  envio_entregue: {
    grupo: "ENVIOS",
    titulo: "pacote entregue",
    quando: "quando a equipe marca a entrega.",
    variaveis: {},
    padrao: "{equipe} marcou seu envio como entregue. conta pra gente como chegou!",
  },

  entrada_aprovada: {
    grupo: "ENTRADA",
    titulo: "boas-vindas à comunidade",
    quando: "quando a equipe aprova o pedido de entrada.",
    variaveis: {},
    padrao: "seu pedido foi aprovado. as CEGs da comunidade já estão na vitrine.",
  },
} as const satisfies Record<string, Modelo>;

export type ChaveMensagem = keyof typeof MODELOS;
/** Variáveis próprias da mensagem; as comuns são preenchidas à parte. */
export type ValoresDe<C extends ChaveMensagem> = Record<
  Extract<keyof (typeof MODELOS)[C]["variaveis"], string>,
  string
>;
export type ValoresComuns = Record<keyof typeof VARIAVEIS_COMUNS, string>;

export const CHAVES = Object.keys(MODELOS) as ChaveMensagem[];
export const ehChave = (s: string | undefined): s is ChaveMensagem =>
  !!s && Object.hasOwn(MODELOS, s);
export const modeloDe = (chave: ChaveMensagem): Modelo => MODELOS[chave];

export const GRUPOS_MENSAGEM: { value: GrupoMensagem; titulo: string; texto: string }[] = [
  {
    value: "ENVIADAS",
    titulo: "enviadas por você",
    texto: "WhatsApp e comunicados. o texto abre pronto na hora de enviar.",
  },
  {
    value: "PAGAMENTOS",
    titulo: "avisos de pagamento",
    texto: "chegam sozinhos nas notificações do app.",
  },
  {
    value: "COMPRAS",
    titulo: "avisos de claims e pedidos",
    texto: "chegam sozinhos nas notificações do app.",
  },
  {
    value: "VITRINE",
    titulo: "avisos da vitrine",
    texto: "vão para quem é joiner da comunidade, um por ação da equipe.",
  },
  {
    value: "CAIXAS",
    titulo: "avisos de fretes, taxas e caixas mercari",
    texto: "vão para quem tem itens na CEG ou na caixa.",
  },
  {
    value: "ENVIOS",
    titulo: "avisos do envio nacional",
    texto: "chegam sozinhos a cada etapa do pacote.",
  },
  {
    value: "ENTRADA",
    titulo: "entrada na comunidade",
    texto: "para quem pediu para participar com o código.",
  },
];

/** Texto que a equipe personalizou. GET /api/comunidade/mensagens devolve só esses. */
export interface MensagemPersonalizada {
  chave: ChaveMensagem;
  texto: string;
  por?: Autoria;
}

export const variaveisDe = (chave: ChaveMensagem): string[] => [
  ...Object.keys(MODELOS[chave].variaveis),
  ...Object.keys(VARIAVEIS_COMUNS),
];

const VARIAVEL = /\{([^{}\n]{1,30})\}/g;
const normal = (s: string) => s.trim().toLowerCase();

/** Troca {variável} pelo valor. Uma passada só: chaves dentro de um valor ficam como estão. */
export const preencher = (texto: string, valores: Record<string, string>): string =>
  texto.replace(VARIAVEL, (inteira, nome: string) =>
    Object.hasOwn(valores, normal(nome)) ? valores[normal(nome)] : inteira,
  );

/** O que está entre chaves e não existe nesta mensagem (ex.: erro de digitação). */
export function variaveisDesconhecidas(chave: ChaveMensagem, texto: string): string[] {
  const conhecidas = variaveisDe(chave);
  return [
    ...new Set(
      [...texto.matchAll(VARIAVEL)]
        .filter((m) => !conhecidas.includes(normal(m[1])))
        .map((m) => m[0]),
    ),
  ];
}

/** Variáveis importantes que ficaram fora do texto. */
export function variaveisEmFalta(chave: ChaveMensagem, texto: string): string[] {
  const usadas = [...texto.matchAll(VARIAVEL)].map((m) => normal(m[1]));
  return (modeloDe(chave).importantes ?? []).filter((v) => !usadas.includes(v));
}
