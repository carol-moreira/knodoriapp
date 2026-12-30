import { Component, computed, input, output, signal } from "@angular/core";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import {
  STATUS_ANUNCIO,
  STATUS_ANUNCIO_META,
  statusDoAnuncio,
  type Anuncio,
  type ItemAnuncio,
  type StatusAnuncio,
} from "@/lib/anuncios";
import { brl, telefoneWhatsApp } from "@/lib/financeiro-types";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Um anúncio, no joiner shopping e no perfil de quem vende. */
@Component({
  selector: "app-anuncio-card",
  imports: [AvatarComponent, IconeSolidoDirective, ImageLightboxComponent, LinkPerfilComponent],
  templateUrl: "./anuncio-card.component.html",
  styleUrl: "./anuncio-card.component.scss",
})
export class AnuncioCardComponent {
  readonly anuncio = input.required<Anuncio>();
  /** No joiner shopping, com quem vende e as ações. No perfil, só o anúncio. */
  readonly naPagina = input(false);
  readonly equipe = input(false);
  readonly editar = output<void>();
  readonly excluir = output<void>();
  readonly ocultar = output<void>();
  readonly mostrar = output<void>();
  /** `itemId` ausente: o set inteiro. */
  readonly status = output<{ status: StatusAnuncio; itemId?: string }>();

  protected readonly STATUS = STATUS_ANUNCIO;
  protected readonly META = STATUS_ANUNCIO_META;
  protected readonly brl = brl;
  protected readonly ampliada = signal(false);
  protected readonly urls = computed(() => this.anuncio().fotos.map((f) => f.url));
  protected readonly situacao = computed(() => statusDoAnuncio(this.anuncio()));
  protected readonly gerencia = computed(() => this.naPagina() && this.anuncio().meu);

  protected readonly preco = computed(() => {
    const { tipo, valor, itens } = this.anuncio();
    if (tipo === "SET") return brl(valor ?? 0);
    const aVenda = itens.filter((i) => i.status !== "VENDIDO");
    const valores = (aVenda.length ? aVenda : itens).map((i) => i.valor ?? 0);
    const menor = Math.min(...valores);
    return `${valores.some((v) => v !== menor) ? "a partir de " : ""}${brl(menor)}`;
  });

  protected readonly whatsapp = computed(() => {
    const { whatsapp, titulo } = this.anuncio();
    const numero = telefoneWhatsApp(whatsapp ?? "");
    const texto = `oi! vi seu anúncio “${titulo}” no joiner shopping da KNODORI. ainda está disponível?`;
    return numero ? `https://wa.me/${numero}?text=${encodeURIComponent(texto)}` : null;
  });

  protected mudar(e: Event, atual: StatusAnuncio, item?: ItemAnuncio): void {
    const status = inputValue(e) as StatusAnuncio;
    // Volta ao valor salvo: a lista recarregada traz o novo, e uma falha não deixa a tela errada
    (e.target as HTMLSelectElement).value = atual;
    this.status.emit({ status, itemId: item?.id });
  }
}
