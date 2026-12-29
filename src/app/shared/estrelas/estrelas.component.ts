import { Component, input } from "@angular/core";
import { ESTRELAS } from "@/lib/feedbacks-types";
import { IconeSolidoDirective } from "../icone-solido/icone-solido.directive";

/**
 * Nota de 1 a 5, só leitura. A cor vem do elemento pai.
 *
 *   <app-estrelas [nota]="feedback.nota" class="text-primary" />
 */
@Component({
  selector: "app-estrelas",
  imports: [IconeSolidoDirective],
  templateUrl: "./estrelas.component.html",
  styleUrl: "./estrelas.component.scss",
  host: { role: "img", "[attr.aria-label]": "nota() + ' de 5 estrelas'" },
})
export class EstrelasComponent {
  readonly nota = input.required<number>();
  protected readonly estrelas = ESTRELAS;
}
