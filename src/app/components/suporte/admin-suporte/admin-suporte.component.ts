import { Component, computed, inject, input } from "@angular/core";
import { CaixaConversasComponent } from "@/components/mensagens/caixa-conversas/caixa-conversas.component";
import type { Conversa } from "@/lib/mensagens-types";
import { CHAT_DIRETO } from "@/services/chat-direto";
import { SuporteService } from "@/services/suporte.service";
import { UsuariosService } from "@/services/usuarios.service";

/** Rota "/suporte" da administração: as conversas com todas as contas. */
@Component({
  selector: "app-admin-suporte",
  imports: [CaixaConversasComponent],
  providers: [{ provide: CHAT_DIRETO, useExisting: SuporteService }],
  templateUrl: "./admin-suporte.component.html",
  styleUrl: "./admin-suporte.component.scss",
})
export class AdminSuporteComponent {
  /** Query param `?com=` — conta da conversa. */
  readonly com = input<string | undefined>();

  private readonly usuarios = inject(UsuariosService).usuarios;

  protected readonly contatos = computed(() =>
    this.usuarios()
      .filter((u) => u.role !== "ADMIN" && u.status === "ATIVO")
      .map((u): Conversa => ({
        id: u.id,
        nome: u.nome,
        username: u.username,
        avatarUrl: u.avatarUrl ?? undefined,
        ativa: true,
        naoLidas: 0,
      })),
  );
}
