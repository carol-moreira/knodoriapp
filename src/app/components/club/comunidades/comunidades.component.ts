import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from "@angular/core";
import { EntrarComunidadeComponent } from "@/components/joiner/entrar-comunidade/entrar-comunidade.component";
import type { ComunidadeNoClub } from "@/lib/club";
import { achou } from "@/lib/tags";
import { AuthService } from "@/services/auth.service";
import { ClubService } from "@/services/club.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/club/comunidades" (dori.club) — todas da plataforma. A aberta recebe na hora; a trancada pede código. */
@Component({
  selector: "app-comunidades",
  imports: [
    EntrarComunidadeComponent,
    EstadoListaComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
  ],
  templateUrl: "./comunidades.component.html",
  styleUrl: "./comunidades.component.scss",
})
export class ComunidadesComponent {
  protected readonly service = inject(ClubService);
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly val = inputValue;
  /** `?ver=<id>`: vem de um anúncio de repasse; a comunidade aparece primeiro. */
  readonly ver = input<string>();

  protected readonly admin = computed(() => this.auth.user()?.role === "ADMIN");
  protected readonly busca = signal("");
  protected readonly codigoAberto = linkedSignal(
    () => this.service.comunidades.valor().find((c) => c.id === this.ver())?.trancada ?? false,
  );
  protected readonly abrindo = signal("");

  protected readonly naTela = computed(() =>
    this.service.comunidades
      .valor()
      .filter((c) => achou(this.busca(), [c.nome, c.instagram, c.responsavel]))
      .sort((a, b) => Number(b.id === this.ver()) - Number(a.id === this.ver())),
  );

  protected usarCodigo(): void {
    this.codigoAberto.set(true);
    setTimeout(() => {
      const campo = this.el.nativeElement.querySelector<HTMLElement>("app-entrar-comunidade input");
      campo?.scrollIntoView({ block: "center" });
      campo?.focus();
    });
  }

  protected async agir(acao: () => Promise<void>, id: string): Promise<void> {
    if (this.abrindo()) return;
    this.abrindo.set(id);
    await this.avisos.tentar(acao());
    this.abrindo.set("");
  }

  protected entrar(c: ComunidadeNoClub): Promise<void> {
    return this.agir(() => this.service.entrar(c), c.id);
  }

  protected sair(c: ComunidadeNoClub): Promise<void> {
    return this.agir(() => this.service.sair(c), c.id);
  }

  protected abrir(c: ComunidadeNoClub): Promise<void> {
    return this.agir(
      () =>
        c.papel === "EQUIPE"
          ? this.auth.trocarComunidade(c.id, "/inicio", "EQUIPE")
          : this.service.abrir(c.id),
      c.id,
    );
  }

  protected numeros(c: ComunidadeNoClub): string {
    const n = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;
    return [
      n(c.joiners, "joiner", "joiners"),
      n(c.cegsAbertas, "CEG aberta", "CEGs abertas"),
      ...(c.avulsos ? [n(c.avulsos, "item avulso", "itens avulsos")] : []),
    ].join(" · ");
  }
}
