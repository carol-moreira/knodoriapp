import { Injectable } from "@angular/core";
import { ChatDireto } from "./chat-direto";

/** Mensagens diretas joiner ↔ GOM. O id de uma conversa é o da pessoa do outro lado. */
@Injectable({ providedIn: "root" })
export class MensagensService extends ChatDireto {
  constructor() {
    super({
      lista: "/api/conversas",
      roles: ["GOM", "JOINER"],
      intervaloMs: 20_000,
      conversa: (id) => `/api/conversas/${encodeURIComponent(id)}`,
      prefixo: "msg_",
    });
  }
}
