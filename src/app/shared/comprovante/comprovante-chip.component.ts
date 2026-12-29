import { Component, computed, input } from "@angular/core";

import { ehImagem, fmtTamanho, type Comprovante } from "@/lib/comprovante";
import { AssinaturaComponent } from "../assinatura/assinatura.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Comprovante anexado: miniatura (imagem) ou ícone (PDF), abre em outra aba e baixa.
 * Mesmo componente para joiner e GOM.
 *
 *   <app-comprovante-chip [comprovante]="c" />
 */
@Component({
  selector: "app-comprovante-chip",
  imports: [IconeSolidoDirective, AssinaturaComponent],
  templateUrl: "./comprovante-chip.component.html",
  styleUrl: "./comprovante-chip.component.scss",
})
export class ComprovanteChipComponent {
  readonly comprovante = input.required<Comprovante>();
  /** Versão de uma linha, sem assinatura (dentro de tabelas). */
  readonly compacto = input(false);
  protected readonly imagem = computed(() => ehImagem(this.comprovante()));
  protected readonly tamanho = computed(() => fmtTamanho(this.comprovante().tamanho));
}
