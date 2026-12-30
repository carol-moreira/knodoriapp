import { Component, input } from "@angular/core";
import { COR_META, nomeDoGrupo, paresDoGrupo, type Grupo } from "@/lib/grupos";

/** Grupo de um item: a cor, o nome dela e com o que ele sai. Nada, se o item não tem grupo. */
@Component({
  selector: "app-selo-grupo",
  templateUrl: "./selo-grupo.component.html",
  styleUrl: "./selo-grupo.component.scss",
})
export class SeloGrupoComponent {
  readonly grupo = input<Grupo>();
  protected readonly COR = COR_META;
  protected readonly nome = nomeDoGrupo;
  protected readonly pares = paresDoGrupo;
}
