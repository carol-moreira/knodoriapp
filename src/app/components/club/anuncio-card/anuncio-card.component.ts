import { DatePipe } from "@angular/common";
import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import {
  STATUS_ANUNCIO,
  STATUS_ANUNCIO_META,
  statusDoAnuncio,
  type Anuncio,
  type Interesse,
  type ItemAnuncio,
  type StatusAnuncio,
} from "@/lib/anuncios";
import { brl, telefoneWhatsApp } from "@/lib/financeiro-types";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { AuthService } from "@/services/auth.service";
import { AnunciosService } from "@/services/anuncios.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { InteresseModalComponent } from "../interesse-modal/interesse-modal.component";

/** Um anúncio, no joiner shop e no perfil de quem vende. */
@Component({
  selector: "app-anuncio-card",
  imports: [
    AvatarComponent,
    DatePipe,
    IconeSolidoDirective,
    ImageLightboxComponent,
    InteresseModalComponent,
    LinkPerfilComponent,
  ],
  templateUrl: "./anuncio-card.component.html",
  styleUrl: "./anuncio-card.component.scss",
})
export class AnuncioCardComponent {
  readonly anuncio = input.required<Anuncio>();
  /** No joiner shop, com quem vende e as ações. No perfil, só o anúncio. */
  readonly naPagina = input(false);
  /** A administração oculta e devolve, mas não compra. */
  readonly moderacao = input(false);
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

  private readonly service = inject(AnunciosService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  private readonly auth = inject(AuthService);
  protected readonly podeComprar = computed(() => this.auth.user()?.role !== "ADMIN");
  protected readonly interessando = signal(false);
  /** No perfil o anúncio não é recarregado: a marca muda aqui. */
  protected readonly interessada = linkedSignal(() => !!this.anuncio().meuInteresse);

  protected async tirarInteresse(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "tirar seu interesse?",
      mensagem: "quem vende deixa de ver o seu contato neste anúncio.",
      confirmar: "tirar",
    });
    if (ok && (await this.avisos.tentar(this.service.tirarInteresse(this.anuncio().id)))) {
      this.interessada.set(false);
    }
  }

  protected linkDe(i: Interesse): string | null {
    const numero = telefoneWhatsApp(i.whatsapp ?? "");
    const texto = `oi! vi seu interesse em “${this.anuncio().titulo}” no joiner shop da KNODORI. vamos combinar?`;
    return numero ? `https://wa.me/${numero}?text=${encodeURIComponent(texto)}` : null;
  }

  protected readonly whatsapp = computed(() => {
    const { whatsapp, titulo } = this.anuncio();
    const numero = telefoneWhatsApp(whatsapp ?? "");
    const texto = `oi! vi seu anúncio “${titulo}” no joiner shop da KNODORI. ainda está disponível?`;
    return numero ? `https://wa.me/${numero}?text=${encodeURIComponent(texto)}` : null;
  });

  protected mudar(e: Event, atual: StatusAnuncio, item?: ItemAnuncio): void {
    const status = inputValue(e) as StatusAnuncio;
    // Volta ao valor salvo: a lista recarregada traz o novo, e uma falha não deixa a tela errada
    (e.target as HTMLSelectElement).value = atual;
    this.status.emit({ status, itemId: item?.id });
  }
}
