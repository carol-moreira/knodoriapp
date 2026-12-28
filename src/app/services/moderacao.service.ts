import { Injectable, computed, inject } from "@angular/core";
import type { SolicitacaoModeracao, TipoModeracao } from "@/lib/moderacao-types";
import { ApiService } from "./api.service";
import { UsuariosService } from "./usuarios.service";

/** Solicitações de remoção/banimento de joiners: a GOM pede, o admin decide. */
@Injectable({ providedIn: "root" })
export class ModeracaoService {
  private readonly api = inject(ApiService);
  private readonly usuarios = inject(UsuariosService);

  readonly recurso = this.api.recurso<SolicitacaoModeracao[]>("/api/moderacao", [], {
    roles: ["ADMIN", "GOM"],
    intervaloMs: 60_000,
  });

  /** Mais recentes primeiro (ordem do servidor). */
  readonly solicitacoes = this.recurso.valor;

  /** Fila do admin (badge da navegação). */
  readonly pendentes = computed(() => this.solicitacoes().filter((s) => s.status === "PENDENTE"));

  /** Última solicitação sobre a joiner na comunidade (mostra o andamento na página da GOM). */
  ultimaDoJoiner(joinerId: string, comunidadeId: string): SolicitacaoModeracao | undefined {
    return this.solicitacoes().find(
      (s) => s.joinerId === joinerId && s.comunidadeId === comunidadeId,
    );
  }

  async solicitar(tipo: TipoModeracao, joinerId: string, motivo: string): Promise<void> {
    await this.api.post("/api/moderacao", { tipo, joinerId, motivo });
    await this.recurso.recarregar();
  }

  /** Admin aprova: o servidor aplica a remoção / o banimento. */
  aprovar(id: string, resposta = ""): Promise<void> {
    return this.decidir(id, "aprovar", resposta);
  }

  recusar(id: string, resposta = ""): Promise<void> {
    return this.decidir(id, "recusar", resposta);
  }

  private async decidir(id: string, acao: "aprovar" | "recusar", resposta: string): Promise<void> {
    try {
      await this.api.post(`/api/moderacao/${encodeURIComponent(id)}/${acao}`, { resposta });
    } finally {
      // Mesmo com erro (ex.: outro admin já decidiu), a lista volta a bater com o servidor
      await Promise.all([this.recurso.recarregar(), this.usuarios.recurso.recarregar()]);
    }
  }
}
