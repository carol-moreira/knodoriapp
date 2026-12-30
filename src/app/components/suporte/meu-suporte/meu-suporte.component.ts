import { Component, computed, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ChatThreadComponent } from "@/components/mensagens/chat-thread/chat-thread.component";
import { AuthService } from "@/services/auth.service";
import { SuporteService } from "@/services/suporte.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";

/** Rota "/suporte" de GOM e joiner: a conversa da conta com a administração da KNODORI. */
@Component({
  selector: "app-meu-suporte",
  imports: [ChatThreadComponent, EstadoListaComponent, RouterLink],
  templateUrl: "./meu-suporte.component.html",
  styleUrl: "./meu-suporte.component.scss",
})
export class MeuSuporteComponent {
  protected readonly suporte = inject(SuporteService);
  private readonly auth = inject(AuthService);

  protected readonly ehGom = computed(() => this.auth.user()?.role === "GOM");
  /** A própria: a única que o servidor manda, mesmo antes da primeira mensagem. */
  protected readonly conversa = computed(() => this.suporte.conversas()[0] ?? null);
  private readonly abertaId = computed(() => this.conversa()?.id ?? null);
  protected readonly aberta = this.suporte.acompanhar(this.abertaId);
}
