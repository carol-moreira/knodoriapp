import { Component, computed, inject, signal } from "@angular/core";
import {
  ComunicadoModalComponent,
  type ComunicadoConfirm,
} from "@/components/gom/comunicado-modal/comunicado-modal.component";
import { ResumoFinanceiroComponent } from "@/components/gom/resumo-financeiro/resumo-financeiro.component";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { AvisosService } from "@/shared/avisos/avisos.service";

/** Rota "/financeiro". */
@Component({
  selector: "app-gom-financeiro-page",
  imports: [ResumoFinanceiroComponent, ComunicadoModalComponent],
  templateUrl: "./gom-financeiro.page.html",
  styleUrl: "./gom-financeiro.page.scss",
})
export class GomFinanceiroPage {
  private readonly pedidos = inject(PedidosMercariService);
  protected readonly solicitacoes = this.pedidos.solicitacoes;
  private readonly avisos = inject(AvisosService);
  protected readonly comunicandoId = signal<string | null>(null);

  protected readonly comunicandoSol = computed(
    () => this.solicitacoes().find((s) => s.id === this.comunicandoId()) ?? null,
  );

  protected async handleConfirmar({ id }: ComunicadoConfirm): Promise<void> {
    const s = this.comunicandoSol();
    this.comunicandoId.set(null);
    const r = s && (await this.pedidos.conferirPagamento(s));
    if (r) await this.avisos.tentar(this.pedidos.alterarStatus(id, "PAGO", r.arquivo));
  }
}
