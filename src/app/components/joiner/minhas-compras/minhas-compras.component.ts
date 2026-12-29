import { Component, computed, inject, signal } from "@angular/core";
import { Router } from "@angular/router";

import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { EnviosService } from "@/services/envios.service";
import { rotuloEtapa } from "@/lib/envios-types";
import type { ItemParaAvaliar } from "@/lib/feedbacks-types";
import { FeedbackModalComponent } from "../../feedbacks/feedback-modal/feedback-modal.component";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { toPedidoJoiner, type PedidoJoiner } from "./minhas-compras.model";
import { PedidoCardComponent } from "./pedido-card/pedido-card.component";
import { SolicitarRepasseModalComponent } from "./solicitar-repasse-modal/solicitar-repasse-modal.component";

@Component({
  selector: "app-minhas-compras",
  imports: [
    EstadoListaComponent,
    FeedbackModalComponent,
    IconeSolidoDirective,
    PedidoCardComponent,
    SolicitarRepasseModalComponent,
  ],
  templateUrl: "./minhas-compras.component.html",
  styleUrl: "./minhas-compras.component.scss",
})
export class MinhasComprasComponent {
  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  protected readonly fila = inject(PedidosMercariService);
  private readonly router = inject(Router);
  protected readonly envios = inject(EnviosService);

  /** Pedidos da joiner logada na fila Mercari da GOM (um repasse confirmado muda a dona). */
  protected readonly pedidos = computed<PedidoJoiner[]>(() => {
    const userId = this.auth.user()?.id;
    if (!userId) return [];
    return this.fila
      .solicitacoes()
      .filter((s) => s.joinerId === userId)
      .map((s) => {
        const cob = s.cegId ? this.cegs.porId(s.cegId)?.cobranca : undefined;
        const valor = cob?.porJoiner[userId];
        return toPedidoJoiner(
          s,
          cob && valor !== undefined
            ? {
                valor,
                pago: cob.pagoPor?.includes(userId) ?? false,
                comprovantes: cob.comprovantes?.[userId] ?? [],
              }
            : undefined,
        );
      });
  });
  protected readonly repasseOpen = signal(false);
  protected readonly repassePedido = signal<PedidoJoiner | null>(null);

  protected readonly ativos = this.pedidos;

  /** Itens de CEG e avulsos já entregues, sem feedback (os do mercari têm o botão no card). */
  protected readonly outrosEntregues = computed(() =>
    this.envios.esperandoFeedback().filter((i) => i.origem === "CLAIM"),
  );
  protected readonly avaliando = signal<ItemParaAvaliar[] | null>(null);

  protected avaliar(refId: string): void {
    const item = this.envios.itemEnviado(refId);
    if (item) this.avaliando.set([item]);
  }

  /** Etapa do envio nacional do pedido, se já foi pedido. */
  protected envioEtapa(pedidoId: string): string | null {
    const envio = this.envios.envioDoItem(pedidoId);
    return envio ? rotuloEtapa(envio.status, envio.modalidade) : null;
  }

  /** Envio nacional: abre a página de envios já com o pedido selecionado. */
  protected solicitarEnvio(pedido: PedidoJoiner): void {
    void this.router.navigate(["/envios"], { queryParams: { pedido: pedido.id } });
  }

  protected abrirRepasse(pedido: PedidoJoiner | null): void {
    this.repassePedido.set(pedido);
    this.repasseOpen.set(true);
  }

  protected fecharRepasse(): void {
    this.repasseOpen.set(false);
    this.repassePedido.set(null);
  }
}
