import { Component, computed, effect, inject, input } from "@angular/core";
import { Router } from "@angular/router";
import { ROTA_INICIO } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { AuthScreenComponent } from "@/components/auth/auth-screen/auth-screen.component";

/**
 * Rota "/login": abertura e boas-vindas. Com `?etapa=entrar` (ou `?erro=`, na volta do Google)
 * abre direto no formulário.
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
  protected readonly formulario = computed(() => this.etapa() === "entrar" || !!this.erro());

  constructor() {
    // Se já está autenticada, redireciona
    effect(() => {
      const user = this.auth.user();
      if (this.auth.status() !== "authenticated" || !user) return;
      this.goToNext();
    });
  }

  protected irParaFormulario(): void {
    void this.router.navigate(["/login"], { queryParams: { etapa: "entrar" } });
  }

  protected irParaBoasVindas(): void {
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
      void this.router.navigateByUrl(ROTA_INICIO, { replaceUrl: true });
    }
  }
}
