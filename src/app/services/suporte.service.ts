import { Injectable, computed } from "@angular/core";
import { ChatDireto } from "./chat-direto";

/** Suporte: conta ↔ administração da KNODORI. O id de uma conversa é o da conta atendida. */
@Injectable({ providedIn: "root" })
export class SuporteService extends ChatDireto {
  /** Para a administração: conversas em que a última mensagem é da pessoa. */
  readonly semResposta = computed(() =>
    this.conversas().filter((c) => c.ativa && c.ultima && !c.ultima.minha),
  );

  constructor() {
    super({
      lista: "/api/suporte",
      roles: ["ADMIN", "GOM", "JOINER"],
      intervaloMs: 30_000,
      conversa: (id) => `/api/suporte/${encodeURIComponent(id)}`,
      prefixo: "sup_",
    });
  }
}
