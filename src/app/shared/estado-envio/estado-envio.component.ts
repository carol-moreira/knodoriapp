import { Component, inject, input, output } from "@angular/core";
import type { EnvioNaTela } from "@/lib/mensagens-types";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Rodapé da bolha de uma mensagem a caminho: "enviando" ou "não foi enviada, tentar de novo". */
@Component({
  selector: "app-estado-envio",
  imports: [IconeSolidoDirective],
  templateUrl: "./estado-envio.component.html",
  styleUrl: "./estado-envio.component.scss",
})
export class EstadoEnvioComponent {
  readonly envio = input.required<EnvioNaTela>();
  readonly reenviar = output<void>();
  readonly descartar = output<void>();

  private readonly confirm = inject(ConfirmService);

  protected async excluir(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "excluir a mensagem?",
      mensagem: "ela não foi enviada e o texto se perde.",
    });
    if (ok) this.descartar.emit();
  }
}
