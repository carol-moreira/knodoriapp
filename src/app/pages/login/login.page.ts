import { Component, computed, effect, inject, input } from "@angular/core";
import { Router } from "@angular/router";
import { ROTA_ACESSO, ROTA_INICIO } from "@/lib/auth";
import { AberturaService } from "@/services/abertura.service";
import { AuthService } from "@/services/auth.service";
import { AuthScreenComponent } from "@/components/auth/auth-screen/auth-screen.component";

/**
 * Rota "/login": abertura e boas-vindas. Com `?etapa=entrar` (ou `?erro=`, na volta do Google)
 * abre direto no formulário. Com `?adicionar=1`, conecta outra conta sem sair da que está aberta.
 */
@Component({
  selector: "app-login-page",
  imports: [AuthScreenComponent],
  templateUrl: "./login.page.html",
  styleUrl: "./login.page.scss",
})
export class LoginPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly etapa = input<string>();
  readonly erro = input<string>();
  readonly adicionar = input<string>();
  protected readonly formulario = computed(() => this.etapa() === "entrar" || !!this.erro());
  /** Conta já aberta que veio conectar outra (o erro é a volta do Google nesse caminho). */
  private readonly adicionando = computed(
    () => (this.adicionar() === "1" || !!this.erro()) && !!this.auth.user(),
  );

  constructor() {
    // Do formulário em diante, cadastro e termos aparecem sem repetir a abertura
    const abertura = inject(AberturaService);
    effect(() => this.formulario() && abertura.vista.set(true));
    // Com a sessão já aberta, vai para o app
    effect(() => {
      const user = this.auth.user();
      if (this.auth.status() !== "authenticated" || !user || this.adicionando()) return;
      this.goToNext();
    });
  }

  protected irParaFormulario(): void {
    void this.router.navigate(["/login"], { queryParams: { etapa: "entrar" } });
  }

  protected irParaBoasVindas(): void {
    if (this.adicionando()) return void this.router.navigateByUrl(ROTA_INICIO);
    void this.router.navigate(["/login"], { replaceUrl: true });
  }

  protected handleSuccess(): void {
    if (!this.auth.user()) return;
    this.goToNext();
  }

  private goToNext(): void {
    const user = this.auth.user();
    if (!user) return;
    if (this.auth.needsOnboarding()) {
      void this.router.navigateByUrl("/onboarding", { replaceUrl: true });
    } else {
      void this.router.navigateByUrl(ROTA_ACESSO, { replaceUrl: true });
    }
  }
}
