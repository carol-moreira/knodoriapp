import { Component, input, signal, type OnInit } from "@angular/core";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";

import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Seção colapsável do extrato. */
@Component({
  selector: "app-extrato-section",
  imports: [IconeSolidoDirective],
  templateUrl: "./extrato-section.component.html",
  styleUrl: "./extrato-section.component.scss",
})
export class ExtratoSectionComponent implements OnInit {
  readonly icon = input.required<IconeNome>();
  readonly titulo = input.required<string>();
  readonly badge = input.required<string>();
  readonly defaultOpen = input(false);
  protected readonly open = signal(false);

  ngOnInit(): void {
    // Estado inicial vem de defaultOpen (como useState(defaultOpen))
    this.open.set(this.defaultOpen());
  }
}
