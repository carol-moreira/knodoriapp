import { Directive, ElementRef, effect, inject, input } from "@angular/core";
import { ICONES, type IconeNome } from "./icones.gerado";

/**
 * Ícone do Dinkie Icons (pixelado, 12 × 12), o conjunto do app inteiro. Pinta com a cor do texto:
 *
 *   <svg appIconeSolido="shopping-bag" class="h-4 w-4"></svg>
 *
 * Quando o ícone muda: `[appIconeSolido]="aberto() ? 'up-one' : 'down-one'"`.
 * Nunca menor que h-3 (12 px): abaixo disso os pixels somem. Múltiplos de 12 ficam perfeitos.
 * No meio de um texto, use `class="inline h-3 w-3 align-[-2px]"`.
 */
@Directive({
  selector: "svg[appIconeSolido]",
  host: {
    viewBox: "0 0 12 12",
    fill: "none",
    "shape-rendering": "crispEdges",
    "aria-hidden": "true",
  },
})
export class IconeSolidoDirective {
  readonly appIconeSolido = input.required<IconeNome>();

  constructor() {
    const el = inject<ElementRef<SVGSVGElement>>(ElementRef).nativeElement;
    effect(() => {
      // Conteúdo fixo, gerado do pacote de ícones
      el.innerHTML = ICONES[this.appIconeSolido()];
    });
  }
}
