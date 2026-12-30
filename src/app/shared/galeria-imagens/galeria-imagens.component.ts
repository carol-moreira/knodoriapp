import { Component, computed, input, output, signal } from "@angular/core";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

export interface ImagemDaGaleria {
  id: string;
  url: string;
}

/** Miniaturas em linha; um toque amplia. Com `editavel`, cada uma tem o botão de excluir. */
@Component({
  selector: "app-galeria-imagens",
  imports: [IconeSolidoDirective, ImageLightboxComponent],
  templateUrl: "./galeria-imagens.component.html",
  styleUrl: "./galeria-imagens.component.scss",
})
export class GaleriaImagensComponent {
  readonly imagens = input.required<ImagemDaGaleria[]>();
  /** De quem são as imagens (leitor de tela). */
  readonly nome = input.required<string>();
  readonly editavel = input(false);
  /** Id da imagem. Quem recebe pergunta antes de excluir. */
  readonly excluir = output<string>();

  protected readonly urls = computed(() => this.imagens().map((i) => i.url));
  protected readonly aberta = signal<number | null>(null);
}
