import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";
import { AVISO_VENDA, statusDoAnuncio, type Anuncio, type StatusAnuncio } from "@/lib/anuncios";
import { achou } from "@/lib/tags";
import { AnunciosService } from "@/services/anuncios.service";
import { AuthService } from "@/services/auth.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { AnuncioCardComponent } from "../anuncio-card/anuncio-card.component";
import { AnuncioModalComponent } from "../anuncio-modal/anuncio-modal.component";

type Filtro = "TODOS" | "SET" | "UNITARIO" | "REPASSE" | "MEUS" | "OCULTOS";

/** Rota "/club/shop" (dori.club) — itens pessoais e repasses anunciados na plataforma inteira. */
@Component({
  selector: "app-joiner-shop",
  imports: [
    AnuncioCardComponent,
    AnuncioModalComponent,
    DialogComponent,
    EstadoListaComponent,
    IconeSolidoDirective,
  ],
  templateUrl: "./joiner-shop.component.html",
  styleUrl: "./joiner-shop.component.scss",
})
export class JoinerShopComponent {
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly service = inject(AnunciosService);
  protected readonly val = inputValue;
  protected readonly AVISO = AVISO_VENDA;
  /** `?ver=meus`: o aviso de interesse abre já nos próprios anúncios. */
  readonly ver = input<string>();

  /** A administração da plataforma só modera. */
  protected readonly admin = computed(() => this.auth.user()?.role === "ADMIN");

  protected readonly busca = signal("");
  protected readonly filtro = linkedSignal<Filtro>(() =>
    this.ver() === "meus" && !this.admin() ? "MEUS" : "TODOS",
  );
  protected readonly filtros = computed<{ id: Filtro; nome: string }[]>(() => [
    { id: "TODOS", nome: "todos" },
    { id: "SET", nome: "sets" },
    { id: "UNITARIO", nome: "por unidade" },
    { id: "REPASSE", nome: "repasses" },
    this.admin() ? { id: "OCULTOS", nome: "ocultos" } : { id: "MEUS", nome: "meus anúncios" },
  ]);
  protected readonly naTela = computed(() => {
    const f = this.filtro();
    return this.service.recurso.valor().filter(
      (a) =>
        (f === "MEUS"
          ? a.meu
          : f === "OCULTOS"
            ? a.oculto
            : // Vendidos e ocultos só aparecem no filtro próprio
              !a.oculto &&
              statusDoAnuncio(a) !== "VENDIDO" &&
              (f === "TODOS" || (f === "REPASSE" ? !!a.repasse : a.tipo === f && !a.repasse))) &&
        achou(this.busca(), [
          a.titulo,
          a.descricao,
          a.autor.nome,
          a.autor.username,
          a.repasse?.comunidade.nome,
          ...a.itens.map((i) => i.nome),
        ]),
    );
  });

  /** O anúncio aberto por completo; some sozinho se sair da lista. */
  private readonly abertoId = signal("");
  protected readonly aberto = computed(() =>
    this.service.recurso.valor().find((a) => a.id === this.abertoId()),
  );
  protected abrir(id: string): void {
    this.abertoId.set(id);
  }

  protected readonly criando = signal(false);
  protected readonly editando = signal<Anuncio | null>(null);

  protected fechar(): void {
    this.criando.set(false);
    this.editando.set(null);
  }

  protected async excluir(a: Anuncio): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `excluir “${a.titulo}”?`,
      mensagem: "o anúncio e as fotos somem para todo mundo.",
    });
    if (ok) await this.avisos.tentar(this.service.excluir(a.id));
  }

  protected async ocultar(a: Anuncio): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `ocultar o anúncio de ${a.autor.username}?`,
      mensagem:
        "ele sai da página e do perfil, e a pessoa recebe um aviso. dá para desfazer em “ocultos”.",
      confirmar: "ocultar",
      icone: "preview-off",
    });
    if (ok) await this.avisos.tentar(this.service.ocultar(a.id));
  }

  protected async mostrar(a: Anuncio): Promise<void> {
    await this.avisos.tentar(this.service.mostrar(a.id));
  }

  protected async mudarStatus(
    a: Anuncio,
    e: { status: StatusAnuncio; itemId?: string },
  ): Promise<void> {
    await this.avisos.tentar(this.service.mudarStatus(a.id, e.status, e.itemId));
  }
}
