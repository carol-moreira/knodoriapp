import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { Title } from "@angular/platform-browser";
import { Router } from "@angular/router";
import type { Subscription } from "rxjs";
import { telefoneWhatsApp } from "@/lib/financeiro-types";
import { linkHttp, rotaPerfil, type PerfilPublico } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { PerfilAnunciosComponent } from "./perfil-anuncios/perfil-anuncios.component";
import { PerfilComunidadeComponent } from "./perfil-comunidade/perfil-comunidade.component";
import { EditarPerfilComponent } from "./editar-perfil/editar-perfil.component";

type Estado = "carregando" | "pronto" | "nao-encontrado" | "erro";

/** Rota "/perfil/:username" — perfil, com os itens e as atividades na comunidade; a própria pessoa edita por aqui. */
@Component({
  selector: "app-perfil-page",
  imports: [
    AvatarComponent,
    EditarPerfilComponent,
    IconeSolidoDirective,
    PerfilAnunciosComponent,
    PerfilComunidadeComponent,
  ],
  templateUrl: "./perfil.page.html",
  styleUrl: "./perfil.page.scss",
})
export class PerfilPage {
  readonly username = input.required<string>();

  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly auth = inject(AuthService);
  protected readonly estado = signal<Estado>("carregando");
  protected readonly perfil = signal<PerfilPublico | null>(null);
  protected readonly editando = signal(false);

  private readonly editor = viewChild(EditarPerfilComponent);
  private pedido: Subscription | null = null;

  protected readonly desde = computed(() => {
    const p = this.perfil();
    return p
      ? new Date(p.desde).toLocaleDateString("pt-BR", { month: "long", year: "numeric" })
      : "";
  });
  /** Só vira link se for http(s), mesmo que o servidor devolva outra coisa. */
  protected readonly wishlist = computed(() => {
    const url = this.perfil()?.wishlistUrl;
    return url && linkHttp(url)
      ? { url, texto: url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") }
      : null;
  });

  /** Só se a pessoa deixou o telefone visível. */
  protected readonly whatsapp = computed(() => {
    const numero = telefoneWhatsApp(this.perfil()?.telefone ?? "");
    return numero ? `https://wa.me/${numero}` : null;
  });

  constructor() {
    effect((onCleanup) => {
      const username = this.username();
      untracked(() => {
        // Já é o perfil na tela (o endereço foi só corrigido para o @ atual)
        if (this.perfil()?.username !== `@${username}`) this.carregar();
      });
      onCleanup(() => this.pedido?.unsubscribe());
    });
  }

  protected carregar(): void {
    const username = this.username();
    this.pedido?.unsubscribe();
    if (this.perfil()?.username !== `@${username}`) {
      this.perfil.set(null);
      this.estado.set("carregando");
    }
    this.pedido = this.http
      .get<PerfilPublico>(`/api/perfis/${encodeURIComponent(username)}`)
      .subscribe({
        next: (p) => {
          this.perfil.set(p);
          this.estado.set("pronto");
          this.title.setTitle(`${p.nome} (${p.username}) · KNODORI`);
          // @ antigo ou com outra caixa: o endereço passa a ser o atual
          if (p.username !== `@${username}`) this.irPara(p.username);
        },
        error: (e: HttpErrorResponse) =>
          this.estado.set(e.status === 404 ? "nao-encontrado" : "erro"),
      });
  }

  protected salvo(): void {
    this.editando.set(false);
    const atual = this.auth.user()?.username;
    if (atual && atual !== this.perfil()?.username) this.irPara(atual);
    else this.carregar();
  }

  /** canDeactivate da rota: avisa antes de descartar uma edição (a sessão encerrada não espera). */
  podeSair(): boolean | Promise<boolean> {
    if (!this.auth.user()) return true;
    return this.editor()?.podeDescartar() ?? true;
  }

  private irPara(username: string): void {
    void this.router.navigate(rotaPerfil(username), { replaceUrl: true });
  }
}
