import { Component, computed, input, model } from "@angular/core";
import { juntarTags, semAcento } from "@/lib/tags";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Fileira de tags para filtrar uma lista. Com mais de uma, o resultado precisa ter todas. */
@Component({
  selector: "app-filtro-tags",
  imports: [IconeSolidoDirective],
  templateUrl: "./filtro-tags.component.html",
  styleUrl: "./filtro-tags.component.scss",
})
export class FiltroTagsComponent {
  /** Tags do que está na tela. */
  readonly opcoes = input.required<string[]>();
  readonly escolhidas = model<string[]>([]);

  /** As escolhidas primeiro: continuam ali mesmo que o resultado fique vazio. */
  protected readonly tags = computed(() => juntarTags(this.escolhidas(), this.opcoes()));

  protected ativa(tag: string): boolean {
    return this.escolhidas().some((t) => semAcento(t) === semAcento(tag));
  }

  protected alternar(tag: string): void {
    this.escolhidas.update((e) =>
      this.ativa(tag) ? e.filter((t) => semAcento(t) !== semAcento(tag)) : [...e, tag],
    );
  }
}
