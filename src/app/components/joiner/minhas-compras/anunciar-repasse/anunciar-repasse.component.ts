import { Component, computed, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AnuncioModalComponent } from "@/components/club/anuncio-modal/anuncio-modal.component";
import { statusDoAnuncio } from "@/lib/anuncios";
import { ROTA_SHOP } from "@/lib/club";
import { AnunciosService } from "@/services/anuncios.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import type { ItemRepasse } from "../minhas-compras.model";

/** Botão de minhas compras que anuncia o repasse do item no joiner shop, ou leva ao anúncio que já existe. */
@Component({
  selector: "app-anunciar-repasse",
  imports: [AnuncioModalComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./anunciar-repasse.component.html",
  styleUrl: "./anunciar-repasse.component.scss",
})
export class AnunciarRepasseComponent {
  readonly item = input.required<ItemRepasse>();
  private readonly anuncios = inject(AnunciosService);
  protected readonly ROTA_SHOP = ROTA_SHOP;
  protected readonly abrindo = signal(false);
  protected readonly anunciado = computed(() =>
    this.anuncios.recurso
      .valor()
      .some((a) => a.repasse?.refId === this.item().refId && statusDoAnuncio(a) !== "VENDIDO"),
  );
}
