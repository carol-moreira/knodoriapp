import { Injectable, inject } from "@angular/core";
import type { CegPost, CegPostTipo } from "@/lib/ceg-posts-types";
import { ApiService } from "./api.service";

/** Novidades (postagens) que a GOM publica em cada CEG; as joiners com itens nela são avisadas. */
@Injectable({ providedIn: "root" })
export class CegPostsService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<CegPost[]>("/api/novidades", [], {
    roles: ["GOM", "JOINER"],
  });
  readonly posts = this.recurso.valor;

  /** Postagens da CEG, mais recentes primeiro. */
  daCeg(cegId: string): CegPost[] {
    return this.posts().filter((p) => p.cegId === cegId);
  }

  publicar(cegId: string, tipo: CegPostTipo, texto: string): Promise<void> {
    return this.api.post(`/api/cegs/${cegId}/novidades`, { tipo, texto });
  }

  remover(id: string): Promise<void> {
    return this.api.delete(`/api/novidades/${id}`);
  }
}
