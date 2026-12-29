import { Component, computed, input } from "@angular/core";
import { IconeSolidoDirective } from "../icone-solido/icone-solido.directive";
import type { IconeNome } from "../icone-solido/icones.gerado";

type Gesto = "pulinho" | "balanco" | "passeio" | "voo" | "aceno" | "pulso" | "tremida";

/** Cada ícone se mexe do seu jeito; os outros dão um pulinho. */
const GESTO: Partial<Record<IconeNome, Gesto>> = {
  "shopping-bag": "balanco",
  remind: "balanco",
  transporter: "passeio",
  shopping: "passeio",
  airplane: "voo",
  "five-five": "aceno",
  fireworks: "aceno",
  like: "pulso",
  success: "pulso",
  "check-one": "pulso",
  "alarm-clock": "tremida",
  caution: "tremida",
  delete: "tremida",
  forbid: "tremida",
  "people-delete-one": "tremida",
};

/**
 * Ícone animado dos pop-ups de confirmação: entra com um "pop", faz o gesto dele e descansa.
 * Com `festa`, solta estrelinhas. Tamanho, fundo e cor vêm das classes de quem usa:
 *
 *   <app-icone-animado nome="shopping-bag" festa class="h-20 w-20 rounded-circulo bg-primary/10" />
 */
@Component({
  selector: "app-icone-animado",
  imports: [IconeSolidoDirective],
  templateUrl: "./icone-animado.component.html",
  styleUrl: "./icone-animado.component.scss",
  host: { "aria-hidden": "true" },
})
export class IconeAnimadoComponent {
  readonly nome = input.required<IconeNome>();
  readonly festa = input(false, { transform: (v: boolean | string) => v === "" || v === true });

  protected readonly estrelas = [0, 1, 2, 3, 4, 5, 6, 7];
  protected readonly gesto = computed(() => GESTO[this.nome()] ?? "pulinho");
}
