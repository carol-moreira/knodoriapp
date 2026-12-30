import { Component, computed, inject, input } from "@angular/core";
import type { NovaMensagem } from "@/lib/mensagens-types";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { MensagensService } from "@/services/mensagens.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ChatThreadComponent } from "../chat-thread/chat-thread.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/mensagens" — conversa da joiner com a GOM. */
@Component({
  selector: "app-joiner-mensagens",
  imports: [
    EstadoListaComponent,
    AvatarComponent,
    LinkPerfilComponent,
    IconeSolidoDirective,
    ChatThreadComponent,
  ],
  templateUrl: "./joiner-mensagens.component.html",
  styleUrl: "./joiner-mensagens.component.scss",
})
export class JoinerMensagensComponent {
  /** Query param `?pedido=` — já abre com o pedido vinculado (botão do card de compras). */
  readonly pedido = input<string | undefined>();

  private readonly pedidosService = inject(PedidosMercariService);
  protected readonly mensagensService = inject(MensagensService);

  /** A da comunidade ativa: a única que o servidor manda. */
  protected readonly conversa = computed(() => this.mensagensService.conversas()[0] ?? null);

  private readonly auth = inject(AuthService);
  private readonly comunidades = inject(ComunidadeService);
  /** Compra na comunidade pela qual é responsável: não há com quem conversar. */
  protected readonly responsavel = computed(() => {
    const id = this.auth.user()?.comunidadeId;
    return this.comunidades.minhas().some((c) => c.id === id && c.papel === "DONA");
  });

  private readonly abertaId = computed(() => this.conversa()?.id ?? null);
  protected readonly aberta = this.mensagensService.acompanhar(this.abertaId);

  protected readonly meusPedidos = this.pedidosService.solicitacoes;

  protected readonly pedidoInicial = computed(
    () => this.meusPedidos().find((s) => s.id === this.pedido())?.id ?? null,
  );

  protected enviar(nova: NovaMensagem): void {
    const c = this.conversa();
    if (c) this.mensagensService.enviar(c.id, nova);
  }
}
