import { Component, input } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { COR_META, nomeDoGrupo, paresDoGrupo, type Grupo } from "@/lib/grupos";

/** Grupo de k-pop do item e a cor com que ele sai junto. Nada, se não tem nenhum dos dois. */
@Component({
  selector: "app-selo-grupo",
  imports: [IconeSolidoDirective],
  templateUrl: "./selo-grupo.component.html",
  styleUrl: "./selo-grupo.component.scss",
})
export class SeloGrupoComponent {
  readonly grupo = input<Grupo>();
  readonly kpop = input<string>();
  protected readonly COR = COR_META;
  protected readonly nome = nomeDoGrupo;
  protected readonly pares = paresDoGrupo;
}
