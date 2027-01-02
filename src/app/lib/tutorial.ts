// ---------------------------------------------------------------------------
// Tutorial guiado: assuntos e passos de cada role. Os ids são gravados na conta
// (tabela `tutoriais`): mudar um texto é livre, mudar um id faz o assunto voltar a "não visto".
//
// `alvo` são valores de `data-tutorial` nos templates, em ordem de preferência; vale o primeiro
// visível. Os itens da navegação já têm `nav:/caminho`, e quando o item da rota está escondido o
// destaque vai para o botão do menu. Sem alvo na tela (lista vazia, por exemplo), o destaque vai
// para o item da navegação que leva à rota do passo.
// ---------------------------------------------------------------------------

import type { UserRole } from "./auth";
import { CLUB, ROTA_COMUNIDADES, ROTA_SHOP, ROTA_SOCIAL } from "./club";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";

export interface PassoTutorial {
  id: string;
  rota: string;
  alvo?: string[];
  titulo: string;
  texto: string;
}

export interface AssuntoTutorial {
  id: string;
  titulo: string;
  icone: IconeNome;
  passos: PassoTutorial[];
}

/** O que a conta já viu no role atual. */
export interface ProgressoTutorial {
  /** Ids dos assuntos vistos até o fim. */
  vistos: string[];
  /** Passo em que o tutorial inteiro foi interrompido; null se terminou. */
  passo: string | null;
}

const AVISOS: PassoTutorial = {
  id: "avisos",
  rota: "/inicio",
  alvo: ["topo:avisos"],
  titulo: "notificações",
  texto:
    "tudo o que precisa da sua atenção chega no sino. toque em um aviso para abrir a tela dele.",
};

const CLUBE: AssuntoTutorial = {
  id: "club",
  titulo: CLUB,
  icone: "diamond-one",
  passos: [
    {
      id: "shop",
      rota: ROTA_SHOP,
      alvo: ["novo-anuncio"],
      titulo: "joiner shop",
      texto:
        "o dori.club é da KNODORI inteira, à parte das comunidades, e você entra nele pelo menu da sua foto, com o mesmo login. no joiner shop, anuncie itens da sua coleção, veja repasses de outras pessoas e combine a venda direto com quem tocar em “tenho interesse”.",
    },
    {
      id: "social",
      rota: ROTA_SOCIAL,
      alvo: ["social"],
      titulo: "social",
      texto:
        "aqui ficam os perfis públicos de toda a plataforma. o seu também aparece, a não ser que você deixe o perfil privado em preferências.",
    },
    {
      id: "comunidades",
      rota: ROTA_COMUNIDADES,
      alvo: ["comunidades"],
      titulo: "comunidades",
      texto:
        "todas as comunidades da KNODORI estão aqui, e você entra em quantas quiser. as que têm cadeado pedem o código e a aprovação da equipe.",
    },
  ],
};

const CONTA: AssuntoTutorial = {
  id: "conta",
  titulo: "sua conta",
  icone: "people",
  passos: [
    {
      id: "conta",
      rota: "/inicio",
      alvo: ["topo:perfil"],
      titulo: "sua conta",
      texto:
        "na sua foto ficam as suas comunidades, para trocar de uma para outra, o dori.club, o perfil, as configurações, as cores do app, as outras contas deste aparelho, o suporte da KNODORI, para relatar problemas no app, e a saída. em preferências ficam os avisos, com um botão para cada assunto que chega como push, quem vê o seu perfil e o seu telefone, senha e este tutorial, para rever quando quiser.",
    },
  ],
};

export const TUTORIAL: Record<UserRole, AssuntoTutorial[]> = {
  JOINER: [
    {
      id: "inicio",
      titulo: "primeiros passos",
      icone: "all-application",
      passos: [
        {
          id: "inicio",
          rota: "/inicio",
          alvo: ["inicio"],
          titulo: "boas-vindas à KNODORI",
          texto:
            "este é o seu resumo: compras, pagamentos e o que está a caminho. toque em um cartão para abrir os detalhes.",
        },
        AVISOS,
        {
          id: "mensagens",
          rota: "/inicio",
          alvo: ["topo:mensagens"],
          titulo: "mensagens",
          texto: "ficou com dúvida? fale direto com a equipe da sua comunidade por aqui.",
        },
      ],
    },
    {
      id: "comprar",
      titulo: "comunidade e compras",
      icone: "shop",
      passos: [
        {
          id: "vitrine",
          rota: "/vitrine",
          alvo: ["entrar-comunidade", "vitrine"],
          titulo: "comunidade e vitrine",
          texto:
            "entre em uma comunidade pela lista do dori.club. depois, as CEGs abertas, os itens avulsos e os repasses de joiners dela aparecem aqui.",
        },
        {
          id: "claims",
          rota: "/claims",
          alvo: ["claims"],
          titulo: "claims",
          texto:
            "cada CEG tem uma sala. separe os itens antes de abrir e, com a rodada aberta, envie o rascunho com um toque para entrar na fila. a equipe confirma quem ficou com ele.",
        },
        {
          id: "calculadora",
          rota: "/calculadora",
          alvo: ["calculadora"],
          titulo: "compras no Mercari",
          texto:
            "achou algo no Mercari? cole o link, diga o que vem no anúncio e veja o valor em reais antes de pedir. você paga depois que a equipe confirmar o pedido.",
        },
      ],
    },
    {
      id: "pagar",
      titulo: "pedidos e pagamentos",
      icone: "wallet",
      passos: [
        {
          id: "compras",
          rota: "/compras",
          alvo: ["compras"],
          titulo: "minhas compras",
          texto:
            "tudo o que você comprou no Mercari, em CEGs e avulso fica aqui. marque itens ou uma CEG inteira para pagar de uma vez, no Pix ou no cartão, acompanhe a etapa e, se quiser, repasse um item já pago.",
        },
        {
          id: "extrato",
          rota: "/financeiro",
          alvo: ["financeiro"],
          titulo: "financeiro",
          texto:
            "pague aqui o que está em aberto, incluindo fretes e taxas, e veja o que já foi pago.",
        },
      ],
    },
    {
      id: "receber",
      titulo: "CEGs, envios e feedbacks",
      icone: "transporter",
      passos: [
        {
          id: "cegs",
          rota: "/cegs",
          alvo: ["cegs"],
          titulo: "minhas CEGs",
          texto: "veja em que etapa está cada CEG com itens seus e leia as novidades da equipe.",
        },
        {
          id: "envios",
          rota: "/envios",
          alvo: ["envios"],
          titulo: "envio para a sua casa",
          texto:
            "o que já chegou na comunidade aparece aqui. escolha os itens e confirme o endereço: a equipe manda as opções de frete no chat ou no WhatsApp.",
        },
        {
          id: "feedbacks",
          rota: "/feedbacks",
          alvo: ["feedbacks"],
          titulo: "feedbacks",
          texto: "recebeu? conte como chegou e veja os feedbacks da comunidade.",
        },
      ],
    },
    CLUBE,
    CONTA,
  ],

  GOM: [
    {
      id: "inicio",
      titulo: "primeiros passos",
      icone: "all-application",
      passos: [
        {
          id: "inicio",
          rota: "/inicio",
          alvo: ["inicio"],
          titulo: "boas-vindas à KNODORI",
          texto:
            "este é o resumo da operação: quantos pedidos há em cada etapa e o que está parado.",
        },
        AVISOS,
        {
          id: "mensagens",
          rota: "/inicio",
          alvo: ["topo:mensagens"],
          titulo: "mensagens",
          texto: "as conversas com joiners ficam aqui. toda a equipe lê e responde no mesmo lugar.",
        },
      ],
    },
    {
      id: "comunidade",
      titulo: "sua comunidade",
      icone: "peoples",
      passos: [
        {
          id: "ajustes",
          rota: "/ajustes",
          alvo: ["ajustes", "topo:perfil"],
          titulo: "ajustes da comunidade",
          texto:
            "eles abrem pelo menu da sua foto. em comunidade estão a logo, que aparece no topo do app e nas notificações, a opção de trancar a comunidade, o código de entrada, a equipe e o código para chamar admins. em recebimento, a chave Pix e o WhatsApp com que joiners pagam. em mensagens você muda os textos prontos enviados a joiners. em taxas você define como as cotações são calculadas.",
        },
        {
          id: "membros",
          rota: "/membros",
          alvo: ["pedidos-entrada"],
          titulo: "joiners",
          texto:
            "com a comunidade trancada, aprove aqui quem pediu para entrar com o código. a página também mostra as compras e a situação de cada joiner.",
        },
      ],
    },
    {
      id: "cegs",
      titulo: "CEGs e claims",
      icone: "layers",
      passos: [
        {
          id: "cegs",
          rota: "/cegs",
          alvo: ["nova-ceg"],
          titulo: "crie uma CEG",
          texto:
            "informe os dados e, se já tiver, os itens (dá para colar a lista inteira) e o horário da rodada. depois, tudo da CEG fica no cartão dela: itens, status, novidades e pagamentos. com tudo pago, confirme os pagamentos para liberar a cobrança de frete e taxas.",
        },
        {
          id: "itens",
          rota: "/itens",
          alvo: ["novo-item"],
          titulo: "banco de itens",
          texto:
            "guarde aqui os itens da comunidade. a página abre nos disponíveis, que podem entrar em uma CEG ou ficar à venda na vitrine, como avulsos. os filtros mostram também os que estão em CEG e os que já têm dono.",
        },
        {
          id: "meus-itens",
          rota: "/meus-itens",
          alvo: ["meus-itens"],
          titulo: "meus itens",
          texto:
            "quer ficar com um item? toque em “atrelar a mim” nele, no banco ou na CEG. tudo o que é seu aparece aqui, com o frete e as taxas a pagar. joiners não veem de quem é.",
        },
        {
          id: "claims",
          rota: "/claims",
          alvo: ["claims"],
          titulo: "claims",
          texto:
            "com a rodada aberta, as mensagens com código de item viram uma fila por ordem de chegada. você confirma quem fica com cada item.",
        },
      ],
    },
    {
      id: "mercari",
      titulo: "Mercari e financeiro",
      icone: "shopping-bag",
      passos: [
        {
          id: "fila",
          rota: "/fila",
          alvo: ["fila"],
          titulo: "fila mercari",
          texto:
            "os pedidos de compra chegam aqui. confirme cada um para liberar o pagamento e depois mude o status conforme avança: joiners recebem o aviso. as caixas ficam no fim da página, e dá para voltar uma etapa se algo foi marcado errado.",
        },
        {
          id: "financeiro",
          rota: "/financeiro",
          alvo: ["financeiro"],
          titulo: "financeiro",
          texto:
            "quanto já entrou, quem tem pagamento em aberto e quais pagamentos esperam conferência. cobre uma pessoa ou avise várias de uma vez.",
        },
      ],
    },
    {
      id: "envios",
      titulo: "envios e feedbacks",
      icone: "transporter",
      passos: [
        {
          id: "envios",
          rota: "/envios",
          alvo: ["envios"],
          titulo: "envios nacionais",
          texto:
            "os pedidos de envio aparecem por etapa. comece por “a fazer”, que reúne o que depende da equipe.",
        },
        {
          id: "feedbacks",
          rota: "/feedbacks",
          alvo: ["incluir-imagens", "feedbacks"],
          titulo: "feedbacks",
          texto:
            "veja como os itens chegaram e inclua prints de elogios. antes, cubra os dados pessoais.",
        },
      ],
    },
    CLUBE,
    CONTA,
  ],

  ADMIN: [
    {
      id: "inicio",
      titulo: "primeiros passos",
      icone: "all-application",
      passos: [
        {
          id: "inicio",
          rota: "/inicio",
          alvo: ["inicio"],
          titulo: "boas-vindas à KNODORI",
          texto:
            "este é o resumo da plataforma, com as contas GOM ativas e o que precisa de atenção.",
        },
        AVISOS,
      ],
    },
    {
      id: "plataforma",
      titulo: "contas e plataforma",
      icone: "setting-two",
      passos: [
        {
          id: "comunidades",
          rota: "/comunidades",
          alvo: ["comunidades"],
          titulo: "comunidades",
          texto:
            "todas as comunidades, com quantos joiners e admins cada uma tem. quem gere é a GOM; daqui você fala com quem é responsável.",
        },
        {
          id: "suporte",
          rota: "/inicio",
          alvo: ["topo:mensagens"],
          titulo: "suporte",
          texto:
            "as pessoas relatam problemas da plataforma por aqui, e você responde na conversa.",
        },
        {
          id: "usuarios",
          rota: "/usuarios",
          alvo: ["usuarios"],
          titulo: "contas",
          texto:
            "busque contas, mude o papel e suspenda o acesso. os cadastros de comunidade e os pedidos de moderação aparecem no topo.",
        },
        {
          id: "metricas",
          rota: "/metricas",
          alvo: ["nav:/metricas"],
          titulo: "métricas",
          texto: "o movimento da plataforma, calculado a partir dos pedidos e claims pagos.",
        },
        {
          id: "configuracoes",
          rota: "/configuracoes",
          alvo: ["topo:perfil"],
          titulo: "configurações",
          texto:
            "abra pelo menu da sua foto: a situação do banco de dados e dos serviços da plataforma.",
        },
      ],
    },
    CONTA,
  ],
};
