import { Injectable, inject } from "@angular/core";
import type { TaxaAtraso } from "@/lib/atraso";
import { ApiService } from "./api.service";

/** Taxa de atraso da comunidade (equipe). null = não cobra. */
@Injectable({ providedIn: "root" })
export class AtrasoService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<TaxaAtraso | null>("/api/comunidade/atraso", null, {
    roles: ["GOM"],
  });
  readonly taxa = this.recurso.valor;

  /** null desliga. */
  salvar(taxa: Omit<TaxaAtraso, "por"> | null): Promise<void> {
    const url = "/api/comunidade/atraso";
    return taxa ? this.api.put(url, taxa) : this.api.delete(url);
  }

  /** Perdoa a taxa de atraso de um pagamento em aberto. */
  dispensar(joinerId: string, debitoId: string): Promise<void> {
    return this.api.post("/api/atrasos/dispensar", { joinerId, debitoId });
  }
}
