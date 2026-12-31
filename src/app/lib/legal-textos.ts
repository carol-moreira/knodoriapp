import { IDADE_AVISO } from "./auth";
import { DIAS_EXCLUSAO, PLATAFORMA } from "./legal";

// ---------------------------------------------------------------------------
// Textos dos documentos legais. Minuta: precisa da revisão de uma pessoa advogada.
// Mudança que afeta as pessoas → atualize também VERSOES em legal.ts.
// ---------------------------------------------------------------------------

export type PaginaLegal = "termos" | "privacidade" | "termo-gom";

export interface SecaoLegal {
  titulo: string;
  /** Texto simples vira parágrafo; lista vira tópicos. */
  blocos: (string | string[])[];
}

export interface DocumentoLegal {
  titulo: string;
  resumo: string;
  secoes: SecaoLegal[];
}

const FALTA = "[a preencher]";
const responsavel = PLATAFORMA.responsavel ?? FALTA;
const contato = PLATAFORMA.contato ?? FALTA;
const guarda = PLATAFORMA.guarda ?? FALTA;

export const DOCUMENTOS: Record<PaginaLegal, DocumentoLegal> = {
  termos: {
    titulo: "Termos de uso",
    resumo: "As regras para usar a KNODORI, para joiners e GOMs.",
    secoes: [
      {
        titulo: "1. O que é a KNODORI",
        blocos: [
          `A KNODORI é uma plataforma para organizar compras em grupo (CEGs) de produtos de K-pop. Quem responde por ela é ${responsavel}.`,
          "Cada comunidade é administrada por GOM, quem organiza o grupo. É essa pessoa quem abre as CEGs, compra, recebe os pagamentos e envia os itens. A KNODORI oferece a ferramenta: não vende os produtos, não recebe o dinheiro das compras e não faz as entregas.",
        ],
      },
      {
        titulo: "2. Quem pode usar",
        blocos: [
          "Ao criar a conta, você informa a sua data de nascimento, que precisa ser verdadeira. Quem tem menos de 18 anos precisa da autorização de mãe, pai ou responsável legal para usar o app e comprar.",
          "A conta é pessoal. Mantenha seus dados corretos, não divida a senha e avise se perceber um acesso estranho.",
        ],
      },
      {
        titulo: "3. Claims, pagamentos e entregas",
        blocos: [
          [
            "Dar claim é um compromisso de compra. A reserva só vale depois da confirmação de GOM.",
            "O pagamento é combinado e feito diretamente com GOM, fora da KNODORI. Envie no app apenas comprovantes verdadeiros.",
            "Valores em moeda estrangeira são convertidos com as taxas da comunidade. Frete, impostos e taxas podem ser cobrados depois, quando forem conhecidos.",
            "Prazos de compras internacionais dependem de lojas, transportadoras e alfândega.",
          ],
          "O dori.club reúne o joiner shop e a tela social. Ele é da plataforma inteira, à parte das comunidades, e usa o mesmo login e o mesmo perfil. Ele também lista as comunidades: na que está aberta, qualquer conta entra na hora; na trancada, só com o código e a aprovação da equipe. Você pode sair de uma comunidade quando quiser, e as compras e os pagamentos já feitos continuam valendo. No joiner shop, as pessoas vendem itens pessoais entre si e anunciam repasses de itens comprados em uma comunidade. O repasse só vale depois que a equipe dela confirma. Toda a comunicação é feita entre quem vende e quem compra. A KNODORI e quem é responsável por comunidades não participam da venda nem têm responsabilidade pelo processo de compra, como pagamento, entrega e estado do item.",
          "Dúvidas, trocas, cancelamentos e reembolsos são tratados primeiro com GOM. Nada nestes termos retira direitos que a lei garante a você como parte consumidora.",
        ],
      },
      {
        titulo: "4. O que não é permitido",
        blocos: [
          [
            "Enviar comprovante falso ou usar dados de outra pessoa.",
            "Ofender, ameaçar, discriminar ou expor outras pessoas.",
            "Divulgar telefone, endereço ou conversas de alguém sem permissão.",
            "Vender produtos ilegais ou falsificados.",
            "Tentar burlar a segurança do app ou acessar dados de outras comunidades.",
          ],
        ],
      },
      {
        titulo: "5. Remoção e suspensão",
        blocos: [
          "GOMs podem pedir a remoção de joiners da comunidade ou a suspensão da conta, explicando o motivo. A decisão é da administração da KNODORI. Para contestar, escreva para o contato abaixo.",
        ],
      },
      {
        titulo: "6. Encerrar a conta",
        blocos: [
          `Você pode pedir a exclusão da conta no fim da tela de preferências. Os dados são apagados ${DIAS_EXCLUSAO} dias depois do pedido, e até lá dá para cancelar. Antes, é preciso resolver pagamentos, entregas e repasses em aberto. Quem criou uma comunidade pede o encerramento pelo contato, porque há registros de outras pessoas envolvidos.`,
        ],
      },
      {
        titulo: "7. Funcionamento do app",
        blocos: [
          "Trabalhamos para manter o app no ar e seguro, mas pode haver falhas e manutenções. Guarde uma cópia dos seus comprovantes.",
        ],
      },
      {
        titulo: "8. Mudanças e contato",
        blocos: [
          "Se estes termos mudarem de um jeito que afete você, o app mostra a versão nova e pede um novo aceite.",
          `Vale a lei brasileira. Fale com a gente em ${contato}.`,
        ],
      },
    ],
  },

  privacidade: {
    titulo: "Política de privacidade",
    resumo: "Que dados a KNODORI guarda, para quê, quem vê e como você decide sobre eles.",
    secoes: [
      {
        titulo: "1. Quem cuida dos seus dados",
        blocos: [
          `${responsavel} responde pela plataforma e pelos dados da sua conta. Contato para assuntos de privacidade: ${contato}.`,
          "Os dados das suas compras em uma comunidade também são de responsabilidade de GOM dessa comunidade, que os usa para vender, cobrar e enviar.",
        ],
      },
      {
        titulo: "2. Que dados guardamos e para quê",
        blocos: [
          [
            "Conta: nome, @, e-mail, senha (guardada de forma que ninguém consegue ler) e foto. Servem para identificar você e permitir o acesso.",
            "Entrar com o Google: recebemos seu nome, e-mail e foto. Nunca a sua senha do Google.",
            "Perfil: capa, faves e link de wishlist, se você quiser preencher.",
            "Telefone: pedido ao criar a conta, para a equipe da sua comunidade falar com você sobre pedidos e envios. Avisos de pagamento no WhatsApp, só se você ativar.",
            "Data de nascimento: pedida ao criar a conta, para a equipe da comunidade saber com quem está negociando. A equipe vê só a idade e recebe um aviso se você tem 16 anos ou menos.",
            "Endereço: usado no envio nacional dos seus itens.",
            "Recebimento: se você é responsável por uma comunidade e quiser informar, a chave Pix, o nome, a cidade e o WhatsApp para receber pagamentos.",
            "Compras: claims, pedidos, valores, comprovantes, repasses e fretes.",
            "Feedbacks: estrelas, comentário e foto que você publica sobre os itens que recebeu. Tiramos da foto os dados escondidos, como a localização.",
            "Anúncios: título, descrição, itens, valores, fotos e o contato que você quiser informar ao vender no joiner shop. Se você mostrar interesse em um anúncio, os itens e o contato que você deixar para quem vende. Tiramos das fotos os dados escondidos, como a localização. No anúncio de um repasse, aparecem também o nome do item e o da comunidade.",
            "Mensagens: conversas com GOM, nas salas de claims e com a administração da KNODORI.",
            "Segurança: endereço IP, navegador e data dos acessos, e um registro das ações que mudam dados.",
            "Aceites: quando você aceitou os termos e em que versão.",
          ],
          "Os comprovantes que você envia podem mostrar outros dados, como banco e parte do CPF. Se puder, cubra o que não for necessário.",
        ],
      },
      {
        titulo: "3. Por que podemos usar esses dados",
        blocos: [
          [
            "Para cumprir o que você pediu: conta, compras, pagamentos e envios.",
            "Por obrigação legal e para defesa de direitos: registros de pagamento.",
            "Por interesse legítimo: segurança e prevenção de fraude.",
            "Com o seu consentimento: avisos no WhatsApp e notificações push, que você liga e desliga em preferências, e o seu telefone visível para a plataforma, que você também liga e desliga em preferências.",
          ],
          "Não vendemos seus dados nem usamos para publicidade.",
        ],
      },
      {
        titulo: "4. Quem vê",
        blocos: [
          [
            "Quem entrou no app com a própria conta, de qualquer comunidade: nome, @, foto, capa, faves e wishlist do seu perfil, que é o mesmo na plataforma inteira e aparece na tela social do dori.club.",
            "Participantes da comunidade, no seu perfil: os itens que você tem nela. Suas atividades, valores, pagamentos, envios e repasses não aparecem.",
            "Se você deixar o perfil privado, em preferências, ele sai da tela social e outras pessoas veem nele só nome, @, foto e capa. A equipe da comunidade continua vendo o perfil completo de quem é joiner nela.",
            "Participantes da comunidade: o que você escreve nas salas de claims, a sua posição na fila e os seus feedbacks, com nome, @, foto do perfil e o item avaliado. Isso inclui as avaliações de envio que você já tinha feito.",
            "Quem entrou no app com a própria conta, de qualquer comunidade: os seus anúncios no joiner shop, com nome, @, foto do perfil e o contato que você informou. Eles ficam no joiner shop mesmo com o perfil privado.",
            "Quem entrou no app com a própria conta, de qualquer comunidade: o seu telefone, no perfil e nos anúncios, só se você deixar visível em preferências. Ele começa escondido.",
            "Quem entrou no app com a própria conta: as comunidades da plataforma, com nome, logo, Instagram, total de joiners e o @ da pessoa responsável, se o perfil dela não for privado. Quem são os joiners não aparece.",
            "Quem anuncia no joiner shop: seu nome, @, foto e o contato que você deixar, se você mostrar interesse no anúncio.",
            "Joiners da comunidade, ao pagar: a chave Pix, o nome, a cidade e o WhatsApp que a pessoa responsável cadastrou para receber.",
            "Equipe da comunidade: suas compras e atividades nela, a sua idade, telefone, endereço de envio, comprovantes e mensagens.",
            "Administração da KNODORI: nome, @, e-mail, idade e situação da conta, as comunidades de que você participa, as mensagens que você enviar a ela, e o que for preciso para suporte, segurança e moderação.",
          ],
          "Uma comunidade não vê o que você compra em outra.",
        ],
      },
      {
        titulo: "5. Empresas que nos ajudam",
        blocos: [
          [
            "Cloudflare: hospeda o app, o banco de dados e os arquivos.",
            "Google: só se você entrar com ele.",
            "Resend: envia o e-mail de recuperação de senha.",
            "Meta (WhatsApp): recebe telefone, nome, comunidade e valor, só se você ativou esses avisos.",
            "Serviços de notificação do seu navegador ou celular: entregam os avisos push, com o conteúdo criptografado.",
          ],
          "Essas empresas podem guardar dados fora do Brasil.",
        ],
      },
      {
        titulo: "6. Por quanto tempo",
        blocos: [
          [
            "Enquanto a conta existir, guardamos os dados dela.",
            "Os acessos vencem em 30 dias sem uso e são apagados.",
            `Registros de compra e pagamento, com os comprovantes, ficam guardados por ${guarda}, mesmo depois da exclusão da conta.`,
            "Cópias de segurança podem manter dados por mais algum tempo, até serem substituídas.",
          ],
        ],
      },
      {
        titulo: "7. Seus direitos",
        blocos: [
          "Você pode confirmar se tratamos seus dados, acessar, corrigir, pedir a eliminação, retirar um consentimento e saber com quem os dados foram compartilhados. É gratuito.",
          [
            "Corrigir: em editar perfil. A data de nascimento, pelo contato abaixo.",
            "Baixar uma cópia: em preferências, “baixar meus dados”.",
            `Excluir: no fim da tela de preferências, “excluir minha conta”. Os dados são apagados em ${DIAS_EXCLUSAO} dias, e até lá dá para cancelar.`,
            `Outros pedidos: ${contato}. Se a resposta não resolver, você pode procurar a ANPD.`,
          ],
        ],
      },
      {
        titulo: "8. O que acontece quando você exclui a conta",
        blocos: [
          `O pedido pode ser cancelado em preferências por ${DIAS_EXCLUSAO} dias, e até lá a conta continua funcionando. Se surgir uma pendência de pagamento ou entrega nesse prazo, a exclusão espera ela ser resolvida.`,
          "Depois do prazo, apagamos nome, @, e-mail, telefone, data de nascimento, endereços, foto, perfil, acessos, seus feedbacks e anúncios com as fotos e o conteúdo das mensagens que você enviou. Não dá para desfazer.",
          "Continuam guardados, sem o seu nome na conta: valores, datas e itens das compras, e os comprovantes, que podem mostrar seus dados na própria imagem. Textos escritos por outras pessoas, como a resposta de GOM, e imagens incluídas pela equipe nos feedbacks podem citar você.",
        ],
      },
      {
        titulo: "9. Cookies e segurança",
        blocos: [
          "Usamos apenas cookies necessários para manter a sua sessão aberta, inclusive a de outras contas que você conectar no mesmo aparelho. Preferências como o tema ficam no seu aparelho. Não há cookies de publicidade.",
          "O acesso é conferido a cada pedido, as conexões são criptografadas e os comprovantes não ficam em endereços públicos. Se houver um incidente que traga risco para você, vamos avisar.",
        ],
      },
      {
        titulo: "10. Menores de idade",
        blocos: [
          `Para quem tem menos de 18 anos, o uso precisa da autorização de mãe, pai ou responsável legal, que pode pedir acesso aos dados ou a exclusão da conta em ${contato}. Se a pessoa tem ${IDADE_AVISO} anos ou menos, a equipe da comunidade é avisada.`,
        ],
      },
    ],
  },

  "termo-gom": {
    titulo: "Termo para GOMs",
    resumo: "O compromisso de quem administra uma comunidade, como responsável ou admin.",
    secoes: [
      {
        titulo: "1. Sua responsabilidade",
        blocos: [
          "A comunidade aparece para toda a plataforma, na tela de comunidades do dori.club, com nome, logo, Instagram, total de joiners e o seu @, se o seu perfil não for privado. Ela começa aberta, e qualquer conta entra na hora. Quem é responsável pode trancar, em ajustes da comunidade: aí só entra quem tem o código e a aprovação da equipe.",
          "A comunidade é sua. Você responde pelas CEGs que abre: anúncio, compra, preço, prazo, cobrança, entrega, troca e reembolso, além dos impostos e das regras de defesa do consumidor que se aplicarem à sua atividade.",
          `A KNODORI, sob responsabilidade de ${responsavel}, fornece a ferramenta e não participa das vendas.`,
        ],
      },
      {
        titulo: "2. Dados de joiners",
        blocos: [
          "Você decide como usar os dados das compras na sua comunidade e responde por esse uso diante da LGPD. A KNODORI guarda esses dados para você poder trabalhar. Você se compromete a:",
          [
            "usar telefone, endereço, comprovantes e mensagens só para as CEGs;",
            "não publicar nem repassar esses dados, inclusive em grupos de WhatsApp;",
            "mandar mensagem no privado sobre pagamento só para quem aceitou receber;",
            "não guardar cópias fora do app além do necessário, e apagar as que não precisar mais;",
            "atender joiners que pedirem acesso, correção ou exclusão, com a ajuda da KNODORI.",
          ],
        ],
      },
      {
        titulo: "3. Pagamentos",
        blocos: [
          [
            "Receba apenas em conta sua ou da sua atividade.",
            "Informe preço, taxas e prazos antes de cobrar.",
            "Confira cada comprovante no seu banco antes de confirmar.",
            "Se uma compra não acontecer, devolva o dinheiro.",
          ],
        ],
      },
      {
        titulo: "4. Equipe e segurança",
        blocos: [
          "Convide como admin só pessoas de confiança: elas veem os mesmos dados que você. Remova quem sair da equipe. Cada pessoa usa a própria conta.",
          `Se perceber um acesso indevido ou vazamento, avise imediatamente em ${contato}.`,
        ],
      },
      {
        titulo: "5. Descumprimento",
        blocos: [
          "Golpe, uso indevido de dados ou abandono de CEGs pagas podem levar à suspensão da comunidade e da conta, sem prejuízo das medidas legais.",
        ],
      },
    ],
  },
};
