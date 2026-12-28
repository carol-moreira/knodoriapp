import { Injectable, computed, inject } from "@angular/core";
import {
  MAX_POR_DISPARO,
  type Devedor,
  type ResultadoDisparo,
  type ResumoGom,
} from "@/lib/financeiro-types";
import { ApiService } from "./api.service";

/** Financeiro da GOM: quem deve o quê, cobranças enviadas e totais da comunidade. */
@Injectable({ providedIn: "root" })
export class CobrancasService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<Devedor[]>("/api/devedores", [], { roles: ["GOM"] });
  readonly devedores = this.recurso.valor;
  readonly totalEmAberto = computed(() => this.devedores().reduce((t, d) => t + d.total, 0));

  readonly recursoResumo = this.api.recurso<ResumoGom>(
    "/api/financeiro",
    { recebidoItens: 0, recebidoFretes: 0, aReceberItens: 0, aReceberFretes: 0, cegsAbertas: 0 },
    { roles: ["GOM"] },
  );
  readonly resumo = this.recursoResumo.valor;

  /**
   * Avisa que o pagamento está liberado, em partes pequenas (cada uma faz envios externos).
   * `aoReceber` traz o resultado de cada parte.
   */
  async disparar(
    joinerIds: string[],
    aoReceber: (parte: ResultadoDisparo[]) => void,
  ): Promise<void> {
    try {
      for (let i = 0; i < joinerIds.length; i += MAX_POR_DISPARO) {
        const parte = joinerIds.slice(i, i + MAX_POR_DISPARO);
        aoReceber(
          await this.api.post<ResultadoDisparo[]>(
            "/api/cobrancas/disparo",
            { joinerIds: parte },
            [],
          ),
        );
      }
    } finally {
      await this.recurso.recarregar();
    }
  }

  /** Registra a cobrança e avisa a joiner no app. O valor é somado pelo servidor. */
  registrar(joinerId: string, debitoIds: string[], mensagem: string): Promise<void> {
    return this.api.post("/api/cobrancas", { joinerId, debitoIds, mensagem });
  }
}
