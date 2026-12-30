import { Component, input, signal } from "@angular/core";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";

/** Miniatura da foto (proof) de um item; um toque amplia. */
@Component({
  selector: "app-foto-item",
  imports: [ImageLightboxComponent],
  templateUrl: "./foto-item.component.html",
  styleUrl: "./foto-item.component.scss",
})
export class FotoItemComponent {
  readonly src = input.required<string>();
  readonly nome = input.required<string>();
  protected readonly aberta = signal(false);
}
