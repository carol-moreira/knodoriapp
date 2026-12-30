import { Component, inject, input, signal, type OnInit } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { ROTA_INICIO } from "@/lib/auth";
import type { ComoAbrir } from "@/lib/comunidade-types";
import { AuthService } from "@/services/auth.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { SplashComponent } from "@/shared/splash/splash.component";

/**
 * "/abrir?conta=&comunidade=&como=&link=": destino do toque em um push. O aviso pode ser de outra conta
 * conectada neste aparelho ou de outra comunidade: troca antes de abrir a tela. Só troca
 * para onde a pessoa já tem acesso (o servidor confere).
 */
@Component({
  selector: "app-abrir-page",
  imports: [IconeSolidoDirective, RouterLink, SplashComponent],
  templateUrl: "./abrir.page.html",
  styleUrl: "./abrir.page.scss",
})
export class AbrirPage implements OnInit {
  readonly conta = input<string>();
  readonly comunidade = input<string>();
  /** Avisos de equipe abrem a gestão; os de joiner, as compras. */
  readonly como = input<ComoAbrir>();
  readonly link = input<string>();

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** A conta do aviso não está mais conectada neste aparelho. */
  protected readonly desconectada = signal(false);

  async ngOnInit(): Promise<void> {
    await this.auth.pronta;
    const user = this.auth.user();
    const conta = this.conta();
    if (!user) return this.ir("/login?etapa=entrar");
    if (conta && conta !== user.id) {
      // Volta para cá já na conta certa, que ainda pode precisar trocar de comunidade
      const daqui = this.router.url;
      return this.auth.trocarConta(conta, daqui).catch(() => this.desconectada.set(true));
    }
    const link = destinoInterno(this.link());
    const comunidade = this.comunidade();
    const como = this.como();
    const outroJeito = !!como && (como === "JOINER") !== (user.role === "JOINER");
    if (comunidade && (comunidade !== user.comunidadeId || outroJeito)) {
      // Quem saiu daquela comunidade não tem mais o que abrir
      return this.auth.trocarComunidade(comunidade, link, como).catch(() => this.ir(ROTA_INICIO));
    }
    this.ir(link);
  }

  private ir(url: string): void {
    void this.router.navigateByUrl(url, { replaceUrl: true });
  }
}

/** Só telas do próprio app. */
function destinoInterno(link: string | undefined): string {
  if (!link?.startsWith("/")) return ROTA_INICIO;
  const url = new URL(link, location.origin);
  return url.origin === location.origin ? url.pathname + url.search + url.hash : ROTA_INICIO;
}
