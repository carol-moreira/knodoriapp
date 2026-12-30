import { Component, input, output, signal } from "@angular/core";
import type { Comprovante } from "@/lib/comprovante";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Botão "ver comprovante" de um pagamento, com todos os arquivos enviados. `aguardando` destaca o
 * botão e oferece marcar como pago depois de conferir.
 */
@Component({
  selector: "app-ver-comprovantes",
  imports: [ComprovanteChipComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./ver-comprovantes.component.html",
  styleUrl: "./ver-comprovantes.component.scss",
})
export class VerComprovantesComponent {
  readonly comprovantes = input.required<Comprovante[]>();
  /** Do que é o pagamento: "#07 pc jungwon · R$ 25,00". */
  readonly titulo = input.required<string>();
  readonly aguardando = input(false);
  readonly marcarPago = output<void>();

  protected readonly aberto = signal(false);

  protected confirmar(): void {
    this.aberto.set(false);
    this.marcarPago.emit();
  }
}
