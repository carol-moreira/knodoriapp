import { CegsService } from "@/services/cegs.service";
import { Component, computed, inject, input, output, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { ItemEnvio } from "@/lib/envios-types";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import type { SolicitacaoRepasse } from "@/lib/repasse-types";
import { RepassesService } from "@/services/repasses.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstrelasComponent } from "@/shared/estrelas/estrelas.component";
import { ImageLightboxComponent } from "../image-lightbox/image-lightbox.component";
import { AnunciarRepasseComponent } from "../anunciar-repasse/anunciar-repasse.component";
import {
  BAR_COLOR,
  ITEM_LABELS,
  STATUS_BADGE,
  STATUS_LABEL,
  STEPS,
  STEP_INDEX,
  brl,
  fmtDate,
  itensComQuantidade,
  repasseDoPedido,
  resumoItens,
  type CobrancaDoPedido,
  type PedidoJoiner,
} from "../minhas-compras.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

@Component({
  selector: "app-pedido-card",
  imports: [
    AnunciarRepasseComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
    ImageLightboxComponent,
    RouterLink,
    ComprovanteChipComponent,
    EstrelasComponent,
  ],
  templateUrl: "./pedido-card.component.html",
  styleUrl: "./pedido-card.component.scss",
})
export class PedidoCardComponent {
  readonly pedido = input.required<PedidoJoiner>();
  /** Etapa do envio nacional em que o pedido está (null = ainda não pedido). */
  readonly envioEtapa = input<string | null>(null);
  /** O item no envio nacional, com a situação do feedback. */
  readonly itemEnviado = input<ItemEnvio>();
  readonly solicitarRepasse = output<void>();
  readonly solicitarEnvio = output<void>();
  readonly darFeedback = output<void>();
  protected readonly steps = STEPS;
  protected readonly ITEM_LABELS = ITEM_LABELS;
  protected readonly STATUS_BADGE = STATUS_BADGE;
  protected readonly STATUS_LABEL = STATUS_LABEL;
  protected readonly brl = brl;
  protected readonly fmtDate = fmtDate;

  private readonly repasses = inject(RepassesService);
  private readonly fila = inject(PedidosMercariService);
  private readonly cegs = inject(CegsService);
  /** Os do pedido e os da caixa. */
  protected readonly todosComprovantes = computed(() => [
    ...this.pedido().comprovantes,
    ...this.pedido().cobrancas.flatMap((c) => c.comprovantes),
  ]);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);

  /** PIX do pedido: anexa o comprovante e a GOM confere. */
  protected async pagarPedido(): Promise<void> {
    const p = this.pedido();
    const r = await this.comprovantes.pedir({
      titulo: "pagar pedido mercari",
      mensagem: `${this.resumoItens()} — faça o pix para a comunidade e anexe o comprovante.`,
      valor: p.valorBrl,
    });
    if (r?.arquivo)
      await this.avisos.tentar(this.fila.enviarComprovante(p.id, r.arquivo), COMPROVANTE_ENVIADO);
  }

  /** Frete e taxas da caixa. */
  protected async pagarCaixa(c: CobrancaDoPedido): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `frete e taxas da ${this.pedido().cegNome}`,
      mensagem: "faça o pix para a comunidade e anexe o comprovante. a equipe confere e confirma.",
      valor: c.valor,
    });
    if (r?.arquivo) {
      await this.avisos.tentar(this.cegs.pagarCobranca(c.id, r.arquivo), COMPROVANTE_ENVIADO);
    }
  }

  /** Repasse aguardando confirmação da GOM para este pedido. */
  protected readonly repassePendente = computed(
    () => this.repasses.pendentePorItem().get(this.pedido().id) ?? null,
  );

  /** Pago, com a compra confirmada, fora de um envio e sem outro repasse em análise. */
  protected readonly podeRepassar = computed(
    () =>
      this.pedido().pagamentoConfirmado &&
      !!this.pedido().cegId &&
      !this.envioEtapa() &&
      !this.repassePendente(),
  );

  protected readonly itemRepasse = computed(() => repasseDoPedido(this.pedido()));

  protected cancelarRepasse(r: SolicitacaoRepasse): void {
    void this.repasses.cancelar(r);
  }

  protected readonly detalhesOpen = signal(false);
  protected readonly lightboxIndex = signal<number | null>(null);

  protected readonly currentStep = computed(() =>
    Math.min(STEP_INDEX[this.pedido().status], STEPS.length - 1),
  );
  protected readonly imagens = computed(() => this.pedido().imagens ?? []);
  protected readonly hasImages = computed(() => this.imagens().length > 0);
  protected readonly itens = computed(() => itensComQuantidade(this.pedido().itens));
  protected readonly resumoItens = computed(() => resumoItens(this.pedido().itens));

  protected cardClass(): string {
    return `cozy-card overflow-hidden ${this.pedido().status === "AGUARDANDO_PAGAMENTO" ? "border-blue-200/60" : ""}`;
  }

  protected barClass(): string {
    return `h-1 w-full ${BAR_COLOR[this.pedido().status] ?? "bg-primary"}`;
  }

  protected itemLabel(key: string): string {
    return ITEM_LABELS[key] ?? key;
  }

  protected jpy(v: number): string {
    return v.toLocaleString("ja-JP");
  }

  // ── StepBar ──────────────────────────────────────────────────────────────
  protected stepCircleClass(i: number): string {
    const current = this.currentStep();
    return `grid h-6 w-6 place-items-center rounded-circulo border-2 transition-all ${
      i < current
        ? "border-primary bg-primary"
        : i === current
          ? "border-primary bg-primary/10 ring-4 ring-primary/15"
          : "border-border bg-background"
    }`;
  }

  protected stepLabelClass(i: number): string {
    const current = this.currentStep();
    return `text-[9px] font-medium leading-tight text-center whitespace-nowrap ${
      i === current
        ? "font-bold text-primary"
        : i < current
          ? "text-primary/70"
          : "text-muted-foreground"
    }`;
  }

  protected stepLineClass(i: number): string {
    return `mx-1.5 mt-3 h-0.5 flex-1 rounded transition-colors ${
      i < this.currentStep() ? "bg-primary" : "bg-border"
    }`;
  }
}
