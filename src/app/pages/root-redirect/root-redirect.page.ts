import { Component, effect, inject } from "@angular/core";
import { Router } from "@angular/router";
import { ROTA_ACESSO } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { SplashComponent } from "@/shared/splash/splash.component";

/** Rota "/" — redireciona conforme a sessão. */
@Component({
  selector: "app-root-redirect-page",
  imports: [SplashComponent],
  templateUrl: "./root-redirect.page.html",
  styleUrl: "./root-redirect.page.scss",
})
export class RootRedirectPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  constructor() {
    effect(() => {
      const status = this.auth.status();
      const user = this.auth.user();
      const needsOnboarding = this.auth.needsOnboarding();

      if (status === "loading") return;

      if (status === "unauthenticated" || !user) {
        void this.router.navigateByUrl("/login", { replaceUrl: true });
        return;
      }

      if (needsOnboarding) {
        void this.router.navigateByUrl("/onboarding", { replaceUrl: true });
        return;
      }

      void this.router.navigateByUrl(ROTA_ACESSO, { replaceUrl: true });
    });
  }
}
