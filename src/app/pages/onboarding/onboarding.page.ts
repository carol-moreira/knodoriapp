import { Component, ElementRef, afterRenderEffect, effect, inject, viewChild } from "@angular/core";
import { Router } from "@angular/router";
import { ROTA_INICIO } from "@/lib/auth";
import { AberturaService } from "@/services/abertura.service";
import { AuthService } from "@/services/auth.service";
import { AceiteScreenComponent } from "@/components/auth/aceite-screen/aceite-screen.component";
import { CapaAberturaComponent } from "@/components/auth/capa-abertura/capa-abertura.component";
import { OnboardingScreenComponent } from "@/components/auth/onboarding-screen/onboarding-screen.component";
import { SenhaFormComponent } from "@/components/auth/senha-form/senha-form.component";
import { SpinnerComponent } from "@/shared/spinner/spinner.component";

/** Rota "/onboarding": perfil (sem @ ainda), senha (só Google) e aceite dos termos. Quem abre o app aqui vê antes a abertura. */
@Component({
  selector: "app-onboarding-page",
  imports: [
    AceiteScreenComponent,
    CapaAberturaComponent,
    OnboardingScreenComponent,
    SenhaFormComponent,
    SpinnerComponent,
  ],
  templateUrl: "./onboarding.page.html",
  styleUrl: "./onboarding.page.scss",
})
export class OnboardingPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  private readonly abertura = inject(AberturaService);
  /** Decidido ao entrar: quem já passou pela abertura vai direto para a etapa. */
  protected readonly comCapa = !this.abertura.vista();
  protected readonly etapaLiberada = this.abertura.vista.asReadonly();
  private readonly etapa = viewChild.required<ElementRef<HTMLElement>>("etapa");

  constructor() {
    // A capa fica inerte ao sair: o foco vai para a etapa
    afterRenderEffect(() => {
      if (this.comCapa && this.etapaLiberada()) {
        this.etapa().nativeElement.focus({ preventScroll: true });
      }
    });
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

  protected abrirEtapa(): void {
    this.abertura.vista.set(true);
  }

  protected sair(): void {
    void this.auth.signOut();
  }
}
