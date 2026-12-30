import { Component, computed, input, signal } from "@angular/core";
import type { Imagem } from "@/lib/imagem-types";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";

/** Miniatura da primeira foto (proof) de um item, com a quantidade; um toque abre todas. */
@Component({
  selector: "app-foto-item",
  imports: [ImageLightboxComponent],
  templateUrl: "./foto-item.component.html",
  styleUrl: "./foto-item.component.scss",
})
export class FotoItemComponent {
  readonly fotos = input.required<Imagem[]>();
  readonly nome = input.required<string>();
  protected readonly urls = computed(() => this.fotos().map((f) => f.url));
  protected readonly aberta = signal(false);
}
