import { Injectable, computed, inject } from "@angular/core";
import {
  MODELOS,
  preencher,
  type ChaveMensagem,
  type MensagemPersonalizada,
  type ValoresDe,
} from "@/lib/mensagens-prontas";
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";

/** Textos que a equipe personalizou e a montagem das mensagens que a própria GOM envia. */
@Injectable({ providedIn: "root" })
export class MensagensProntasService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly recurso = this.api.recurso<MensagemPersonalizada[]>("/api/comunidade/mensagens", [], {
    roles: ["GOM"],
  });
  readonly personalizadas = computed(
    () => new Map(this.recurso.valor().map((m) => [m.chave, m] as const)),
  );

  /** Texto em vigor, ainda com as {variáveis}. */
  textoDe(chave: ChaveMensagem): string {
    return this.personalizadas().get(chave)?.texto ?? MODELOS[chave].padrao;
  }

  comuns() {
    const u = this.auth.user();
    return {
      comunidade: u?.comunidadeNome ?? "nossa comunidade",
      equipe: u?.username ?? "equipe da comunidade",
    };
  }

  montar<C extends ChaveMensagem>(chave: C, valores: ValoresDe<C>): string {
    return preencher(this.textoDe(chave), { ...this.comuns(), ...valores });
  }

  salvar(chave: ChaveMensagem, texto: string): Promise<void> {
    return this.api.put(`/api/comunidade/mensagens/${chave}`, { texto }, [this.recurso]);
  }

  restaurar(chave: ChaveMensagem): Promise<void> {
    return this.api.delete(`/api/comunidade/mensagens/${chave}`, [this.recurso]);
  }
}
