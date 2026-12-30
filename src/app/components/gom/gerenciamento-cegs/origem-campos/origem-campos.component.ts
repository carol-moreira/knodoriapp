import { Component, input, model } from "@angular/core";
import { ORIGENS, PAISES, type Origem, type Pais } from "@/lib/origem";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS } from "../cegs.model";

/** Campos "origem" e, se for inter, "país" da CEG. A moeda sai deles (lib/origem.ts). */
@Component({
  selector: "app-origem-campos",
  templateUrl: "./origem-campos.component.html",
  styleUrl: "./origem-campos.component.scss",
})
export class OrigemCamposComponent {
  readonly origem = model.required<Origem>();
  readonly pais = model.required<Pais | "">();
  readonly disabled = input(false);
  readonly labelClass = input("text-[11px] font-medium text-muted-foreground");

  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly origens = Object.entries(ORIGENS) as [Origem, string][];
  protected readonly paises = Object.entries(PAISES) as [Pais, (typeof PAISES)[Pais]][];
  protected readonly val = inputValue;
}
