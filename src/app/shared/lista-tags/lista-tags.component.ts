import { Component, input } from "@angular/core";

/** Tags de uma CEG ou de um item, só para ler. */
@Component({
  selector: "app-lista-tags",
  templateUrl: "./lista-tags.component.html",
  styleUrl: "./lista-tags.component.scss",
})
export class ListaTagsComponent {
  readonly tags = input<string[]>();
}
