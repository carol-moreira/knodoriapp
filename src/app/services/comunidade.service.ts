import { Injectable, computed, inject } from "@angular/core";
import type {
  CadastroComunidade,
  Comunidade,
  ComunidadeDaJoiner,
  DadosCadastroComunidade,
  EquipeDaConta,
  MembroComunidade,
  MeuCadastroComunidade,
  MeuPedidoEntrada,
  PedidoEntrada,
} from "@/lib/comunidade-types";
import type { HistoricoPedido, JoinerResumo } from "@/lib/gom-types";
import { ApiService } from "./api.service";

export interface NovoAdmin {
  nome: string;
  email: string;
  username: string;
}

const VAZIA: Comunidade = { id: "", nome: "", gomId: "", criadaEm: "" };

/** GOM: a própria comunidade, a equipe e as joiners. Joiner: as comunidades dela. */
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
  /** Comunidades de cuja equipe a conta faz parte, com o que cada uma tem para fazer. */
  readonly equipes = this.api.recurso<EquipeDaConta[]>("/api/equipes", [], {
    roles: ["GOM"],
    intervaloMs: 60_000,
  }).valor;
  readonly recursoMinhas = this.api.recurso<ComunidadeDaJoiner[]>("/api/minhas-comunidades", [], {
    roles: ["JOINER"],
    intervaloMs: 60_000,
  });
  /** Pedidos de entrada: os que a equipe precisa responder e os da joiner logada. */
  readonly pedidosEntrada = this.api.recurso<PedidoEntrada[]>("/api/comunidade/pedidos", [], {
    roles: ["GOM"],
    intervaloMs: 60_000,
  }).valor;
  readonly meusPedidos = this.api.recurso<MeuPedidoEntrada[]>("/api/entrada", [], {
    roles: ["JOINER"],
    intervaloMs: 60_000,
  }).valor;

  readonly comunidade = computed(() => this.recurso.valor().comunidade);
  /** Joiners da comunidade da GOM logada. */
  readonly joiners = this.recursoJoiners.valor;
  /** Comunidades de que a joiner logada participa. */
  readonly minhas = computed(() => this.recursoMinhas.valor().filter((c) => c.participa));
  /** A comunidade em que a joiner está; undefined se ela não participa (nunca entrou ou já saiu). */
  readonly daJoiner = computed(() => this.minhas().find((c) => c.ativa));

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

  pedirEntrada(codigo: string): Promise<void> {
    return this.api.post("/api/entrada", { codigo });
  }

  cancelarEntrada(id: string): Promise<void> {
    return this.api.delete(`/api/entrada/${encodeURIComponent(id)}`);
  }

  responderEntrada(id: string, aprovar: boolean): Promise<void> {
    const acao = aprovar ? "aprovar" : "recusar";
    return this.api.post(`/api/comunidade/pedidos/${encodeURIComponent(id)}/${acao}`);
  }

  /** O código antigo para de funcionar. */
  gerarCodigo(): Promise<void> {
    return this.api.post("/api/comunidade/codigo");
  }

  /** O convite vale quando ela entrar com esse e-mail. */
  adicionarAdmin(dados: NovoAdmin): Promise<void> {
    return this.api.post("/api/comunidade/membros", dados);
  }

  removerAdmin(id: string): Promise<void> {
    return this.api.delete(`/api/comunidade/membros/${encodeURIComponent(id)}`);
  }

  atualizarComunidade(dados: { nome: string; instagram: string }): Promise<void> {
    return this.api.patch("/api/comunidade", dados);
  }
}
