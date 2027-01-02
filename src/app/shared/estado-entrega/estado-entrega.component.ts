import { Component, input } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Ao lado da hora de uma mensagem própria já gravada: um traço é "entregue" (chegou à conversa) e
 * dois são "lida". Antes disso, quem aparece é `<app-estado-envio>`.
 */
@Component({
  selector: "app-estado-entrega",
  imports: [IconeSolidoDirective],
  templateUrl: "./estado-entrega.component.html",
  styleUrl: "./estado-entrega.component.scss",
})
export class EstadoEntregaComponent {
  readonly lida = input(false);
  /** Escreve o estado, além do ícone: só na última mensagem, para não repetir em todas. */
  readonly comTexto = input(false);
}
