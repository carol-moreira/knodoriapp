import { Component, computed, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { rotaPerfil } from "@/lib/perfil";

/**
 * O @ de uma pessoa, com link para o perfil dela. Cor, tamanho e peso vêm do elemento pai.
 * Não use dentro de <button> ou de outro link.
 *
 *   <app-link-perfil [username]="claim.joinerUsername" />
 */
@Component({
  selector: "app-link-perfil",
  imports: [RouterLink],
  templateUrl: "./link-perfil.component.html",
  styleUrl: "./link-perfil.component.scss",
})
export class LinkPerfilComponent {
  readonly username = input.required<string>();

  protected readonly rota = computed(() => rotaPerfil(this.username()));
}
