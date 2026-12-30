import { Component, computed, inject, input } from "@angular/core";
import type { Conversa } from "@/lib/mensagens-types";
import { CHAT_DIRETO } from "@/services/chat-direto";
import { ComunidadeService } from "@/services/comunidade.service";
import { MensagensService } from "@/services/mensagens.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { CaixaConversasComponent } from "../caixa-conversas/caixa-conversas.component";

/** Rota "/mensagens" — caixa de entrada da GOM com todas as joiners. */
@Component({
  selector: "app-gom-mensagens",
  imports: [CaixaConversasComponent],
  providers: [{ provide: CHAT_DIRETO, useExisting: MensagensService }],
  templateUrl: "./gom-mensagens.component.html",
  styleUrl: "./gom-mensagens.component.scss",
})
export class GomMensagensComponent {
  /** Query param `?com=` — joiner da conversa (link das notificações). */
  readonly com = input<string | undefined>();

  private readonly comunidade = inject(ComunidadeService);
  protected readonly pedidos = inject(PedidosMercariService).solicitacoes;

  /** Quem é responsável também pode comprar, mas a conversa seria com a própria conta. */
  protected readonly contatos = computed(() =>
    this.comunidade
      .joiners()
      .filter((j) => j.id !== this.comunidade.comunidade().gomId)
      .map((j): Conversa => ({
        id: j.id,
        nome: j.nome,
        username: j.username,
        avatarUrl: j.avatarUrl,
        ativa: true,
        naoLidas: 0,
      })),
  );
}
