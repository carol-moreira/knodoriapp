import { Component, computed, input, output } from "@angular/core";
import { RouterLink } from "@angular/router";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { PAGAMENTO_META, brl, fmtDate, type CegGOM, type PagamentoJoiner } from "../cegs.model";

/** Quanto cada joiner deve e já pagou na CEG. O pagamento é marcado em cada item. */
@Component({
  selector: "app-pagamentos-modal",
  imports: [LinkPerfilComponent, DialogComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./pagamentos-modal.component.html",
  styleUrl: "./pagamentos-modal.component.scss",
})
export class PagamentosModalComponent {
  readonly open = input.required<boolean>();
  readonly ceg = input.required<CegGOM | null>();
  readonly pagamentos = input.required<PagamentoJoiner[]>();
  readonly closed = output<void>();
  readonly verItens = output<{ cegId: string; joinerId: string }>();

  protected readonly PAGAMENTO_META = PAGAMENTO_META;
  protected readonly brl = brl;
  protected readonly fmtDate = fmtDate;

  protected readonly ehCaixa = computed(() => this.ceg()?.tipo === "CAIXA_MERCARI");
  protected readonly totalPago = computed(() =>
    this.pagamentos().reduce((s, p) => s + p.valorPago, 0),
  );
  protected readonly totalGeral = computed(() =>
    this.pagamentos().reduce((s, p) => s + p.valorTotal, 0),
  );

  protected readonly descricao = computed(() => {
    const pend = this.pagamentos().filter((p) => p.status !== "PAGO").length;
    return this.pagamentos().length > 0
      ? `${pend} pendente${pend !== 1 ? "s" : ""} · ${brl(this.totalPago())} / ${brl(this.totalGeral())}`
      : "nenhum item confirmado";
  });

  protected progresso(p: PagamentoJoiner): number {
    return p.valorTotal > 0 ? (p.valorPago / p.valorTotal) * 100 : 0;
  }

  protected percentTotal(): number {
    return Math.round((this.totalPago() / this.totalGeral()) * 100);
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }
}
