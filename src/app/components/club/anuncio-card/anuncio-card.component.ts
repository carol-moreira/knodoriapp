import { DatePipe } from "@angular/common";
import { Router, RouterLink } from "@angular/router";
import { Component, computed, inject, input, linkedSignal, output, signal } from "@angular/core";
import { ImageLightboxComponent } from "@/components/joiner/minhas-compras/image-lightbox/image-lightbox.component";
import { CEG_STATUS_META } from "@/lib/ceg-status";
import { ROTA_COMUNIDADES } from "@/lib/club";
import { ClubService } from "@/services/club.service";
import {
  AVISO_REPASSE,
  STATUS_ANUNCIO,
  STATUS_ANUNCIO_META,
  statusDoAnuncio,
  type Anuncio,
  type DadosInteresse,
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
    RouterLink,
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
  /** Na vitrine da comunidade: sem o convite para entrar e sem as ações de quem anunciou. */
  readonly naVitrine = input(false);
  /** Só o essencial, na lista do joiner shop; `abrir` mostra o anúncio completo. */
  readonly resumido = input(false);
  readonly abrir = output<void>();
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
  protected readonly gerencia = computed(
    () => this.naPagina() && !this.naVitrine() && this.anuncio().meu,
  );
  protected readonly AVISO_REPASSE = AVISO_REPASSE;
  protected readonly ROTA_COMUNIDADES = ROTA_COMUNIDADES;
  protected readonly etapa = computed(() => {
    const e = this.anuncio().repasse?.etapa;
    return e ? CEG_STATUS_META[e].label : null;
  });
  /** O repasse só acontece entre quem está na comunidade do item. */
  protected readonly precisaEntrar = computed(() => {
    const r = this.anuncio().repasse;
    return !!r && !r.participo;
  });

  protected readonly categoria = computed(() => {
    const { repasse, tipo, itens } = this.anuncio();
    if (repasse) return this.resumido() ? `repasse · ${repasse.comunidade.nome}` : "repasse";
    if (tipo === "SET") return `set com ${itens.length} itens`;
    return itens.length > 1 ? `por unidade · ${itens.length} itens` : "unitário";
  });
  protected readonly preco = computed(() => {
    const { tipo, valor, itens } = this.anuncio();
    if (tipo === "SET") return { valor: valor ?? 0, aPartir: false };
    const aVenda = itens.filter((i) => i.status !== "VENDIDO");
    const valores = (aVenda.length ? aVenda : itens).map((i) => i.valor ?? 0);
    const menor = Math.min(...valores);
    return { valor: menor, aPartir: valores.some((v) => v !== menor) };
  });
  /** O item, quando o anúncio tem um só: nome, preço e situação já estão no topo do cartão. */
  protected readonly itemUnico = computed(() => {
    const { tipo, itens } = this.anuncio();
    return tipo === "UNITARIO" && itens.length === 1 ? itens[0] : undefined;
  });
  /** Uma situação para o anúncio inteiro: set ou item único. */
  protected readonly situacaoUnica = computed(
    () => this.anuncio().tipo === "SET" || !!this.itemUnico(),
  );
  /** Largura fixa: os campos ficam alinhados em coluna. */
  protected readonly SELECT_CLS =
    "h-9 w-28 shrink-0 rounded-xl border border-border bg-card px-2 text-xs font-semibold";

  private readonly service = inject(AnunciosService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  private readonly auth = inject(AuthService);
  private readonly club = inject(ClubService);
  private readonly router = inject(Router);

  /** Abre o item na vitrine da comunidade dele; entra antes, se ainda não participa. */
  protected async verNaComunidade(): Promise<void> {
    const { repasse, id } = this.anuncio();
    if (!repasse) return;
    const destino = `/vitrine?repasse=${encodeURIComponent(id)}`;
    const user = this.auth.user();
    if (!repasse.participo) return this.club.entrar(repasse.comunidade, destino);
    if (user?.role === "JOINER" && user.comunidadeId === repasse.comunidade.id) {
      await this.router.navigateByUrl(destino);
      return;
    }
    await this.avisos.tentar(this.club.abrir(repasse.comunidade.id, destino));
  }
  protected readonly podeComprar = computed(() => this.auth.user()?.role !== "ADMIN");
  protected readonly interessando = signal(false);
  /** No perfil o anúncio não é recarregado: a marca muda aqui. */
  protected readonly interesse = linkedSignal<DadosInteresse | undefined>(
    () => this.anuncio().meuInteresse,
  );
  protected readonly interessada = computed(() => !!this.interesse());
  /** Vendido, oculto ou fora da comunidade, o servidor recusa: só resta tirar o interesse. */
  protected readonly podeEditarInteresse = computed(
    () =>
      this.interessada() &&
      !this.anuncio().oculto &&
      !this.precisaEntrar() &&
      this.situacao() !== "VENDIDO" &&
      this.podeComprar(),
  );

  protected readonly podeInteressar = computed(
    () =>
      !this.anuncio().meu &&
      !this.anuncio().oculto &&
      !this.interessada() &&
      !this.precisaEntrar() &&
      this.situacao() !== "VENDIDO" &&
      this.podeComprar(),
  );

  protected async tirarInteresse(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "tirar seu interesse?",
      mensagem: "quem vende deixa de ver o seu contato neste anúncio.",
      confirmar: "tirar",
    });
    if (ok && (await this.avisos.tentar(this.service.tirarInteresse(this.anuncio().id)))) {
      this.interesse.set(undefined);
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
