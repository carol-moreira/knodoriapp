import { Component, input } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AnuncioCardComponent } from "@/components/club/anuncio-card/anuncio-card.component";
import type { Anuncio } from "@/lib/anuncios";
import { ROTA_SHOP } from "@/lib/club";

/** Os anúncios da pessoa no joiner shop. São da plataforma inteira, não da comunidade aberta. */
@Component({
  selector: "app-perfil-anuncios",
  imports: [AnuncioCardComponent, RouterLink],
  templateUrl: "./perfil-anuncios.component.html",
  styleUrl: "./perfil-anuncios.component.scss",
})
export class PerfilAnunciosComponent {
  readonly anuncios = input.required<Anuncio[]>();
  readonly meu = input(false);
  protected readonly ROTA_SHOP = ROTA_SHOP;
}
