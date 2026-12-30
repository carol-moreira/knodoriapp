import { Injectable, computed, inject } from "@angular/core";
import type {
  DadosEnvios,
  Endereco,
  EnvioNacional,
  ItemEnvio,
  ItemPronto,
} from "@/lib/envios-types";
import { ApiService, erroDe } from "./api.service";

export interface NovoEnvio {
  itens: ItemEnvio[];
  endereco: Endereco;
  observacao?: string;
}

/**
 * Envios nacionais (GOM: os da comunidade; joiner: os dela). As regras de cada etapa, os eventos
 * assinados e os avisos ficam no servidor (server/envios.ts). As ações devolvem uma mensagem de
 * erro, ou null se deu certo.
 */
@Injectable({ providedIn: "root" })
export class EnviosService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<DadosEnvios>(
    "/api/envios",
    { envios: [], prontos: [], aCaminho: 0 },
    { roles: ["GOM", "JOINER"], intervaloMs: 60_000 },
  );

  /** Envios da conta logada, mais recentes primeiro. */
  readonly todos = computed(() => this.recurso.valor().envios);

  /** Itens da joiner prontos para envio. */
  readonly prontos = computed(() => this.recurso.valor().prontos, {
    // A consulta periódica não pode desfazer a seleção feita na tela
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });

  /** Claims confirmados da joiner que ainda não chegaram (ou não foram pagos). */
  readonly aCaminho = computed(() => this.recurso.valor().aCaminho);

  /** O que espera a GOM (badge): pedidos novos, comprovantes para conferir e pendências. */
  readonly pendentesGom = computed(() =>
    this.todos().filter(
      (e) =>
        e.status === "PENDENTE" ||
        e.status === "AGUARDANDO" ||
        (e.status === "COTACAO_ENVIADA" && !!e.comprovantes?.length),
    ),
  );

  /** O que espera a joiner (badge): frete para pagar e entrega ainda sem nenhum feedback. */
  readonly pendentesJoiner = computed(() =>
    this.todos().filter(
      (e) =>
        (e.status === "COTACAO_ENVIADA" && !e.comprovantes?.length) ||
        (e.status === "ENTREGUE" && e.itens.some((i) => i.esperaFeedback)),
    ),
  );

  /** Itens entregues da joiner ainda sem feedback, com a comunidade de cada um. */
  readonly esperandoFeedback = computed<ItemPronto[]>(() =>
    this.recurso
      .valor()
      .envios.flatMap((e) =>
        e.itens
          .filter((i) => i.esperaFeedback)
          .map((i) => ({ ...i, comunidadeId: e.comunidadeId })),
      ),
  );

  /** O item dentro do envio dele, com a situação do feedback. */
  itemEnviado(refId: string): ItemEnvio | undefined {
    return this.envioDoItem(refId)?.itens.find((i) => i.refId === refId);
  }

  /** Envio que contém o item — pedido Mercari ou item de claim. */
  envioDoItem(refId: string): EnvioNacional | undefined {
    return this.todos().find((e) => e.itens.some((i) => i.refId === refId));
  }

  /** Último endereço usado pela joiner (pré-preenche o próximo envio). */
  ultimoEndereco(): Endereco | undefined {
    return this.todos().find((e) => e.endereco)?.endereco;
  }

  // ── Joiner ───────────────────────────────────────────────────────────────

  solicitar({ itens, endereco, observacao }: NovoEnvio): Promise<string | null> {
    return erroDe(
      this.api.post("/api/envios", {
        itens: itens.map(({ origem, refId }) => ({ origem, refId })),
        endereco,
        observacao,
      }),
    );
  }

  /** Anexa o comprovante do frete (a GOM confere e confirma). */
  pagarFrete(id: string, comprovante: File): Promise<string | null> {
    return erroDe(this.api.enviarArquivo(`/api/comprovantes/ENVIO/${id}`, comprovante));
  }

  // ── GOM ──────────────────────────────────────────────────────────────────

  embalar(id: string): Promise<string | null> {
    return this.etapa(id, "embalar");
  }

  /** As opções foram mandadas por fora (chat ou WhatsApp): abre o prazo de pagamento. */
  opcoesEnviadas(id: string): Promise<string | null> {
    return this.etapa(id, "opcoes-de-frete");
  }

  /** Marca ou desfaz a retirada em mãos, que não passa pelo frete. */
  marcarRetirada(id: string, retirada: boolean): Promise<string | null> {
    return this.etapa(id, "retirada", { retirada });
  }

  /** Confere o frete com o comprovante da joiner ou com `comprovante`, anexado agora pela GOM. */
  async confirmarPagamento(id: string, comprovante?: File): Promise<string | null> {
    const erro = comprovante ? await this.pagarFrete(id, comprovante) : null;
    return erro ?? this.etapa(id, "pagamento");
  }

  postar(id: string, rastreio: string): Promise<string | null> {
    return this.etapa(id, "postar", { rastreio });
  }

  /** GOM marca entregue, ou a joiner confirma que recebeu. */
  marcarEntregue(id: string): Promise<string | null> {
    return this.etapa(id, "entregue");
  }

  /** Intercorrência (transportadora, retenção, dados pendentes…). O motivo é obrigatório. */
  marcarAguardando(id: string, motivo: string): Promise<string | null> {
    return this.etapa(id, "aguardando", { motivo });
  }

  /** Resolve a pendência: o envio volta para a etapa em que estava. */
  retomar(id: string): Promise<string | null> {
    return this.etapa(id, "retomar");
  }

  /** O pedido de envio é apagado e os itens voltam a ficar prontos. */
  cancelar(id: string): Promise<string | null> {
    return erroDe(this.api.delete(`/api/envios/${id}`));
  }

  private etapa(id: string, acao: string, dados: unknown = {}): Promise<string | null> {
    return erroDe(this.api.post(`/api/envios/${id}/${acao}`, dados));
  }
}
