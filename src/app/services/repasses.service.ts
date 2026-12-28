import { Injectable, computed, inject } from "@angular/core";
import type { JoinerCadastro, SolicitacaoRepasse } from "@/lib/repasse-types";
import { ApiService, ErroApi } from "./api.service";

export interface NovaSolicitacaoRepasse {
  pedidoId: string;
  destinatarioId: string;
  observacao?: string;
  comprovante: File;
}

/** Repasses de claim (joiner → joiner). GOM: os da comunidade; joiner: os que ela pediu. */
@Injectable({ providedIn: "root" })
export class RepassesService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<SolicitacaoRepasse[]>("/api/repasses", [], {
    roles: ["GOM", "JOINER"],
  });
  readonly solicitacoes = this.recurso.valor;

  readonly pendentes = computed(() => this.solicitacoes().filter((s) => s.status === "PENDENTE"));

  /** pedidoId → repasse pendente (bloqueia nova solicitação para o mesmo item). */
  readonly pendentePorPedido = computed(
    () =>
      new Map(
        this.pendentes()
          .filter((s) => s.pedidoId)
          .map((s) => [s.pedidoId as string, s]),
      ),
  );

  pendentesDaCeg(cegId: string): number {
    return this.pendentes().filter((s) => s.cegId === cegId).length;
  }

  /** Joiner da mesma comunidade com esse @ exato, ou null. */
  async buscarJoiner(username: string): Promise<JoinerCadastro | null> {
    try {
      return await this.api.get<JoinerCadastro>(
        `/api/joiners/${encodeURIComponent(username.trim().replace(/^@+/, ""))}`,
      );
    } catch (e) {
      if (e instanceof ErroApi && e.status === 404) return null;
      throw e;
    }
  }

  async solicitar(nova: NovaSolicitacaoRepasse): Promise<void> {
    await this.api.enviarArquivo("/api/repasses", nova.comprovante, {
      pedidoId: nova.pedidoId,
      destinatarioId: nova.destinatarioId,
      observacao: nova.observacao ?? "",
    });
  }

  /** GOM confirma: o item passa para a destinatária. */
  confirmar(id: string): Promise<void> {
    return this.api.post(`/api/repasses/${id}/confirmar`);
  }
}
