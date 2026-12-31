import { Component, computed, inject, signal } from "@angular/core";
import { SUCESSO_PEDIDO } from "@/lib/sucesso";
import { CaixasMercariComponent } from "@/components/gom/fila-mercari/caixas-mercari/caixas-mercari.component";
import {
  ConfirmarCompraModalComponent,
  type ConfirmarCompra,
} from "@/components/gom/fila-mercari/confirmar-compra-modal/confirmar-compra-modal.component";
import {
  FilaMercariComponent,
  type StatusChange,
} from "@/components/gom/fila-mercari/fila-mercari.component";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import { etapaMercari, type SolicitacaoGOM } from "@/lib/gom-types";
import { CegsService } from "@/services/cegs.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { AvisosService } from "@/shared/avisos/avisos.service";

import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";

/** Rota "/fila". */
@Component({
  selector: "app-gom-fila-page",
  imports: [
    FilaMercariComponent,
    CaixasMercariComponent,
    ConfirmarCompraModalComponent,
    ImageLightboxComponent,
    EstadoListaComponent,
  ],
  templateUrl: "./gom-fila.page.html",
  styleUrl: "./gom-fila.page.scss",
})
export class GomFilaPage {
  protected readonly pedidos = inject(PedidosMercariService);
  private readonly avisos = inject(AvisosService);
  protected readonly cegs = inject(CegsService);

  protected readonly solicitacoes = this.pedidos.solicitacoes;
  protected readonly confirmandoId = signal<string | null>(null);
  protected readonly proofPedido = signal<SolicitacaoGOM | null>(null);
  /** Comprovante anexado ao pular o pagamento direto para "compra confirmada". */
  private comprovanteDaCompra: File | undefined;
  protected readonly enviando = signal(false);
  protected readonly salvandoId = signal<string | null>(null);

  protected readonly confirmandoSol = computed(
    () => this.solicitacoes().find((s) => s.id === this.confirmandoId()) ?? null,
  );
  protected readonly proximaCaixa = computed(
    () => `caixa mercari ${this.cegs.caixasMercari().length + 1}`,
  );

  protected async handleStatusChange({ id, novoStatus }: StatusChange): Promise<void> {
    const atual = this.solicitacoes().find((s) => s.id === id);
    if (!atual || this.salvandoId() === id) return;
    // Passar por "pago" exige o comprovante (o da joiner, para conferir, ou um anexado agora)
    let comprovante: File | undefined;
    if (this.pedidos.cruzaPagamento(atual.status, novoStatus)) {
      const r = await this.pedidos.conferirPagamento(atual);
      if (!r) return;
      comprovante = r.arquivo;
    }
    // Compra confirmada exige proof + caixa → abre o modal
    if (novoStatus === "COMPRADO") {
      this.comprovanteDaCompra = comprovante;
      this.confirmandoId.set(id);
      return;
    }
    // Voltar uma etapa é correção: não comemora
    const avancou = etapaMercari(novoStatus) > etapaMercari(atual.status);
    this.salvandoId.set(id);
    await this.avisos.tentar(
      this.pedidos.alterarStatus(id, novoStatus, comprovante),
      avancou ? SUCESSO_PEDIDO[novoStatus] : undefined,
    );
    this.salvandoId.set(null);
  }

  protected async handleConfirmarCompra({ id, proofs, cegId }: ConfirmarCompra): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    const comprovante = this.comprovanteDaCompra;
    // O comprovante sobe antes da compra: se ela falhar, a nova tentativa não o envia de novo
    const ok = await this.avisos.tentar(
      this.pedidos.confirmarCompra(id, proofs, cegId, comprovante),
      SUCESSO_PEDIDO.COMPRADO,
    );
    this.enviando.set(false);
    if (ok) this.fecharCompra();
    else if (this.confirmandoSol()?.comprovantes?.length) this.comprovanteDaCompra = undefined;
  }

  protected fecharCompra(): void {
    this.comprovanteDaCompra = undefined;
    this.confirmandoId.set(null);
  }
}
