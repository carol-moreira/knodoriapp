import { CdkMenuItem } from "@angular/cdk/menu";
import { Directive, input } from "@angular/core";

/**
 * Opção de um `cdkMenu` que não fecha o menu ao ser escolhida (tema, claro/escuro). Continua
 * participando da navegação por setas, como um item de rádio.
 */
@Directive({
  selector: "[appItemMenuAberto]",
  host: { role: "menuitemradio", "[attr.aria-checked]": "marcado()" },
  providers: [{ provide: CdkMenuItem, useExisting: ItemMenuAbertoDirective }],
})
export class ItemMenuAbertoDirective extends CdkMenuItem {
  readonly marcado = input(false);

  override trigger(): void {
    super.trigger({ keepOpen: true });
  }
}
