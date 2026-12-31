import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { RouterLink } from "@angular/router";
import { MAX_BUSCA_SOCIAL, type PaginaSocial, type PessoaSocial } from "@/lib/club";
import { rotaPerfil } from "@/lib/perfil";
import { ApiService } from "@/services/api.service";
import { AuthService } from "@/services/auth.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

const ESPERA_MS = 300;

/** Rota "/club/social" (dori.club) — os perfis públicos da plataforma inteira. */
@Component({
  selector: "app-social",
  imports: [AvatarComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./social.component.html",
  styleUrl: "./social.component.scss",
})
export class SocialComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  protected readonly MAX_BUSCA = MAX_BUSCA_SOCIAL;
  protected readonly val = inputValue;
  protected readonly rotaPerfil = rotaPerfil;

  /** A administração da plataforma não aparece na lista. */
  protected readonly eu = computed(() => {
    const user = this.auth.user();
    return user && user.role !== "ADMIN" ? user : null;
  });

  protected readonly busca = signal("");
  protected readonly pessoas = signal<PessoaSocial[]>([]);
  protected readonly temMais = signal(false);
  protected readonly estado = signal<"carregando" | "pronto" | "erro">("carregando");
  protected readonly carregandoMais = signal(false);
  private pagina = 0;
  /** Só a busca mais nova vale: a resposta atrasada é ignorada. */
  private pedido = 0;

  constructor() {
    effect((onCleanup) => {
      const espera = this.busca() ? ESPERA_MS : 0;
      const t = setTimeout(() => untracked(() => void this.carregar()), espera);
      onCleanup(() => clearTimeout(t));
    });
  }

  protected async carregar(pagina = 0): Promise<void> {
    const n = ++this.pedido;
    this.carregandoMais.set(pagina > 0);
    try {
      const query = new URLSearchParams({ busca: this.busca().trim(), pagina: `${pagina}` });
      const r = await this.api.get<PaginaSocial>(`/api/social?${query}`);
      if (n !== this.pedido) return;
      this.pagina = pagina;
      // Alguém novo entre uma página e outra pode repetir quem já está na lista
      this.pessoas.update((antes) => {
        const base = pagina ? antes : [];
        const vistos = new Set(base.map((p) => p.username));
        return [...base, ...r.pessoas.filter((p) => !vistos.has(p.username))];
      });
      this.temMais.set(r.temMais);
      this.estado.set("pronto");
    } catch {
      if (n === this.pedido) this.estado.set("erro");
    } finally {
      if (n === this.pedido) this.carregandoMais.set(false);
    }
  }

  protected verMais(): void {
    void this.carregar(this.pagina + 1);
  }
}
