import { Component, effect, inject } from "@angular/core";
import { Router } from "@angular/router";
import { ROTA_INICIO } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { AceiteScreenComponent } from "@/components/auth/aceite-screen/aceite-screen.component";
import { OnboardingScreenComponent } from "@/components/auth/onboarding-screen/onboarding-screen.component";
import { SenhaFormComponent } from "@/components/auth/senha-form/senha-form.component";
import { SpinnerComponent } from "@/shared/spinner/spinner.component";

/** Rota "/onboarding": perfil (sem @ ainda), senha (só Google) e aceite dos termos. */
@Component({
  selector: "app-onboarding-page",
  imports: [AceiteScreenComponent, OnboardingScreenComponent, SenhaFormComponent, SpinnerComponent],
  templateUrl: "./onboarding.page.html",
  styleUrl: "./onboarding.page.scss",
})
export class OnboardingPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  constructor() {
    effect(() => {
      const status = this.auth.status();
      const user = this.auth.user();
      const needsOnboarding = this.auth.needsOnboarding();

      if (status === "loading") return;
      // Não autenticada → login
      if (status === "unauthenticated" || !user) {
        void this.router.navigateByUrl("/login", { replaceUrl: true });
        return;
      }
      // Já completou onboarding → vai para o dashboard
      if (!needsOnboarding) {
        void this.router.navigateByUrl(ROTA_INICIO, { replaceUrl: true });
      }
    });
  }

  protected sair(): void {
    void this.auth.signOut();
  }
}
