import { Component, computed, inject, input, linkedSignal } from "@angular/core";
import { MessageCircle } from "lucide-angular";
import type { NovaMensagem } from "@/lib/mensagens-types";
import { MensagensService } from "@/services/mensagens.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconDirective } from "@/shared/icon.directive";
import { ChatThreadComponent } from "../chat-thread/chat-thread.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/mensagens" — conversa da joiner com a GOM. */
@Component({
  selector: "app-joiner-mensagens",
  imports: [
    EstadoListaComponent,
    AvatarComponent,
    LinkPerfilComponent,
    IconDirective,
    ChatThreadComponent,
  ],
  templateUrl: "./joiner-mensagens.component.html",
  styleUrl: "./joiner-mensagens.component.scss",
})
export class JoinerMensagensComponent {
  /** Query param `?pedido=` — já abre com o pedido vinculado (botão do card de compras). */
  readonly pedido = input<string | undefined>();

  /** Query param `?com=` — dona da comunidade da conversa (link das notificações). */
  readonly com = input<string | undefined>();

  private readonly pedidosService = inject(PedidosMercariService);
  private readonly avisos = inject(AvisosService);
  protected readonly mensagensService = inject(MensagensService);

  protected readonly icons = { MessageCircle };

  protected readonly conversas = this.mensagensService.conversas;
  protected readonly escolhidaId = linkedSignal<string | null>(() => this.com() ?? null);

  /** A escolhida; senão a da comunidade do pedido; senão a mais recente. */
  protected readonly conversa = computed(() => {
    const lista = this.conversas();
    const pedido = this.pedidosService.solicitacoes().find((s) => s.id === this.pedido());
    return (
      lista.find((c) => c.id === this.escolhidaId()) ??
      lista.find((c) => c.username === pedido?.gomUsername) ??
      lista[0] ??
      null
    );
  });

  private readonly abertaId = computed(() => this.conversa()?.id ?? null);
  protected readonly aberta = this.mensagensService.acompanhar(this.abertaId);

  /** Pedidos feitos com a GOM da conversa aberta. */
  protected readonly meusPedidos = computed(() => {
    const username = this.conversa()?.username;
    return this.pedidosService.solicitacoes().filter((s) => s.gomUsername === username);
  });

  protected readonly pedidoInicial = computed(
    () => this.meusPedidos().find((s) => s.id === this.pedido())?.id ?? null,
  );

  protected readonly enviar = async (nova: NovaMensagem): Promise<boolean> => {
    const c = this.conversa();
    if (!c) return false;
    // Fixa a conversa: a ordem da lista muda quando chega mensagem
    this.escolhidaId.set(c.id);
    return this.avisos.tentar(this.mensagensService.enviar(c.id, nova, this.aberta));
  };

  protected abaClass(ativa: boolean): string {
    return `flex shrink-0 items-center gap-1.5 rounded-pill px-3 py-1.5 text-xs font-medium transition ${
      ativa
        ? "bg-primary text-primary-foreground"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
