import { Component, computed, input } from "@angular/core";
import { brl } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { descontoDe } from "@/lib/desconto";

/** Valor de um item. Com desconto, mostra também o de antes, riscado, e a porcentagem. */
@Component({
  selector: "app-preco",
  templateUrl: "./preco.component.html",
  styleUrl: "./preco.component.scss",
})
export class PrecoComponent {
  readonly valor = input.required<number>();
  readonly cheio = input<number>();
  protected readonly brl = brl;
  protected readonly desconto = computed(() => descontoDe(this.valor(), this.cheio()));
}
