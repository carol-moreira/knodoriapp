import { Injectable, computed, inject } from "@angular/core";
import { PAPEL_LABEL, type AcessoComunidade } from "@/lib/comunidade-types";
import type {
  CadastroComunidade,
  Comunidade,
  ComunidadeDaConta,
  DadosCadastroComunidade,
  DadosRecebimento,
  MembroComunidade,
  MeuCadastroComunidade,
  MeuPedidoEntrada,
  PedidoEntrada,
} from "@/lib/comunidade-types";
import type { Entrada } from "@/lib/club";
import type { HistoricoPedido, JoinerResumo } from "@/lib/gom-types";
import { ApiService } from "./api.service";

const VAZIA: Comunidade = { id: "", nome: "", gomId: "", criadaEm: "" };

/** As comunidades da conta e, para a equipe, os dados, a equipe e joiners da que está aberta. */
@Injectable({ providedIn: "root" })
export class ComunidadeService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<{ comunidade: Comunidade; membros: MembroComunidade[] }>(
    "/api/comunidade",
    { comunidade: VAZIA, membros: [] },
    { roles: ["GOM"] },
  );
  readonly recursoJoiners = this.api.recurso<JoinerResumo[]>("/api/comunidade/joiners", [], {
    roles: ["GOM"],
  });
  /** Comunidades que a conta pode abrir, com o papel dela em cada uma. */
  readonly recursoMinhas = this.api.recurso<ComunidadeDaConta[]>("/api/minhas-comunidades", [], {
    roles: ["GOM", "JOINER"],
    intervaloMs: 60_000,
  });
  /**
   * O que a conta pode abrir, com o papel em cada uma. Quem é da equipe e também compra na mesma
   * comunidade tem duas entradas.
   */
  readonly acessos = computed(() => {
    const lista = this.recursoMinhas.valor();
    const daEquipe = new Set(lista.filter((c) => c.papel !== "JOINER").map((c) => c.id));
    return lista.map((c): AcessoComunidade => ({
      ...c,
      como: c.papel === "JOINER" ? "JOINER" : "EQUIPE",
      detalhe: !c.participa
        ? "você saiu · suas compras continuam aqui"
        : c.papel === "JOINER" && daEquipe.has(c.id)
          ? "joiner · suas compras"
          : PAPEL_LABEL[c.papel],
    }));
  });
  /** Pedidos de entrada: os que a equipe precisa responder e os que a própria conta fez. */
  readonly pedidosEntrada = this.api.recurso<PedidoEntrada[]>("/api/comunidade/pedidos", [], {
    roles: ["GOM"],
    intervaloMs: 60_000,
  }).valor;
  readonly meusPedidos = this.api.recurso<MeuPedidoEntrada[]>("/api/entrada", [], {
    roles: ["GOM", "JOINER"],
    intervaloMs: 60_000,
  }).valor;

  readonly comunidade = computed(() => this.recurso.valor().comunidade);
  /** Joiners da comunidade da GOM logada. */
  readonly joiners = this.recursoJoiners.valor;
  /** Comunidades de que a conta participa, na equipe ou como joiner. */
  readonly minhas = computed(() => this.recursoMinhas.valor().filter((c) => c.participa));
  /** A comunidade em que a joiner está; undefined se ela não participa (nunca entrou ou já saiu). */
  readonly daJoiner = computed(() => this.minhas().find((c) => c.ativa && c.papel === "JOINER"));

  /** Dona primeiro, depois as admins em ordem alfabética. */
  readonly membros = computed(() =>
    [...this.recurso.valor().membros].sort(
      (a, b) =>
        (a.papel === "DONA" ? 0 : 1) - (b.papel === "DONA" ? 0 : 1) ||
        a.nome.localeCompare(b.nome, "pt-BR"),
    ),
  );

  joiner(id: string): JoinerResumo | undefined {
    return this.joiners().find((j) => j.id === id);
  }

  historicoDe(joinerId: string): Promise<HistoricoPedido[]> {
    return this.api.get(`/api/comunidade/joiners/${encodeURIComponent(joinerId)}/historico`);
  }

  // ── Cadastro de comunidade ──

  /** Último pedido da conta (pendente ou recusado); null se nunca pediu. */
  readonly recursoCadastro = this.api.recurso<MeuCadastroComunidade | null>(
    "/api/cadastro-comunidade",
    null,
    { roles: ["GOM", "JOINER"], intervaloMs: 60_000 },
  );
  /** Fila da admin da plataforma. */
  readonly recursoCadastros = this.api.recurso<CadastroComunidade[]>("/api/admin/comunidades", [], {
    roles: ["ADMIN"],
    intervaloMs: 60_000,
  });
  readonly cadastros = this.recursoCadastros.valor;

  pedirCadastro(dados: DadosCadastroComunidade): Promise<void> {
    return this.api.post("/api/cadastro-comunidade", dados);
  }

  cancelarCadastro(): Promise<void> {
    return this.api.delete("/api/cadastro-comunidade");
  }

  decidirCadastro(id: string, aprovar: boolean, resposta: string): Promise<void> {
    const acao = aprovar ? "aprovar" : "recusar";
    return this.api.post(`/api/admin/comunidades/${encodeURIComponent(id)}/${acao}`, { resposta });
  }

  pedirEntrada(codigo: string): Promise<Entrada> {
    return this.api.post<Entrada>("/api/entrada", { codigo });
  }

  cancelarEntrada(id: string): Promise<void> {
    return this.api.delete(`/api/entrada/${encodeURIComponent(id)}`);
  }

  responderEntrada(id: string, aprovar: boolean): Promise<void> {
    const acao = aprovar ? "aprovar" : "recusar";
    return this.api.post(`/api/comunidade/pedidos/${encodeURIComponent(id)}/${acao}`);
  }

  /** Trancada, só entra quem tem o código e a aprovação da equipe. */
  trancar(trancada: boolean): Promise<void> {
    return this.api.put("/api/comunidade/tranca", { trancada });
  }

  /** O código antigo para de funcionar. */
  gerarCodigo(equipe: boolean): Promise<void> {
    return this.api.post("/api/comunidade/codigo", { equipe });
  }

  removerAdmin(id: string): Promise<void> {
    return this.api.delete(`/api/comunidade/membros/${encodeURIComponent(id)}`);
  }

  atualizarComunidade(dados: { nome: string; instagram: string }): Promise<void> {
    return this.api.patch("/api/comunidade", dados);
  }

  /** Define a logo; `null` volta para a da KNODORI. */
  async salvarLogo(logo: File | null): Promise<string | null> {
    if (!logo) {
      await this.api.delete("/api/comunidade/logo");
      return null;
    }
    const form = new FormData();
    form.append("arquivo", logo);
    return (await this.api.post<{ logoUrl: string }>("/api/comunidade/logo", form)).logoUrl;
  }

  /** Chave Pix e WhatsApp com que a comunidade recebe. */
  salvarRecebimento(dados: DadosRecebimento): Promise<void> {
    return this.api.put("/api/comunidade/recebimento", dados);
  }
}
