import { Component, computed, inject, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { MAX_CONTAS, ROTA_INICIO, type ContaConectada } from "@/lib/auth";
import { CLUB, ROTA_SHOP } from "@/lib/club";
import type { AcessoComunidade } from "@/lib/comunidade-types";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Rota "/acesso": a primeira tela de quem abre o app com a sessão aberta. A pessoa escolhe onde entrar
 * (comunidade e papel, administração, dori.club) ou passa para outra conta deste aparelho.
 */
@Component({
  selector: "app-acesso-page",
  imports: [AvatarComponent, EstadoListaComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./acesso.page.html",
  styleUrl: "./acesso.page.scss",
})
export class AcessoPage {
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  private readonly router = inject(Router);
  protected readonly comunidade = inject(ComunidadeService);

  protected readonly CLUB = CLUB;
  protected readonly ROTA_SHOP = ROTA_SHOP;
  protected readonly ROTA_INICIO = ROTA_INICIO;
  protected readonly LINHA =
    "flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3 text-left shadow-sm transition hover:border-primary/40 disabled:opacity-60";
  protected readonly ICONE =
    "grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted text-foreground";
  protected readonly user = this.auth.user;
  protected readonly admin = computed(() => this.user()?.role === "ADMIN");

  private readonly contas = signal<ContaConectada[]>([]);
  protected readonly outrasContas = computed(() => this.contas().filter((c) => !c.atual));
  protected readonly podeAdicionar = computed(() => this.contas().length < MAX_CONTAS);
  /** O que foi tocado, enquanto a troca recarrega o app. */
  protected readonly abrindo = signal("");

  constructor() {
    // Sem a lista de contas, o resto da tela continua funcionando
    this.auth.contas().then(
      (c) => this.contas.set(c),
      () => undefined,
    );
  }

  protected chave(c: AcessoComunidade): string {
    return c.id + c.papel;
  }

  protected entrar(c: AcessoComunidade): Promise<void> {
    return this.agir(this.chave(c), async () => {
      if (c.ativa) await this.router.navigateByUrl(ROTA_INICIO);
      else await this.auth.trocarComunidade(c.id, ROTA_INICIO, c.como);
    });
  }

  protected trocarConta(id: string): Promise<void> {
    return this.agir(id, () => this.auth.trocarConta(id));
  }

  private async agir(chave: string, acao: () => Promise<void>): Promise<void> {
    if (this.abrindo()) return;
    this.abrindo.set(chave);
    await this.avisos.tentar(acao());
    this.abrindo.set("");
  }
}
