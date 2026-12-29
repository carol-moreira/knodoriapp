import { Component, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";

import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Seção do dashboard admin com header, badge, link e estado vazio opcional. */
@Component({
  selector: "app-painel-section",
  imports: [IconeSolidoDirective, RouterLink],
  templateUrl: "./painel-section.component.html",
  styleUrl: "./painel-section.component.scss",
})
export class PainelSectionComponent {
  readonly icon = input.required<IconeNome>();
  readonly title = input.required<string>();
  readonly count = input.required<number>();
  readonly countLabel = input("total");
  readonly href = input.required<string>();
  readonly linkLabel = input.required<string>();
  readonly iconColor = input.required<string>();
  readonly iconBg = input.required<string>();
  readonly alert = input(false);
  readonly emptyLabel = input<string>();
}
