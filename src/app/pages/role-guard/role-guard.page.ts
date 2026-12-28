import { Component, computed, effect, inject, input, untracked } from "@angular/core";
import { Router, RouterOutlet } from "@angular/router";
import type { UserRole } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";

/**
 * Layout das rotas de um role. A entrada é decidida pelo `canMatch` (acesso.guard.ts), que não
 * roda de novo sozinho: aqui a tela reage se a sessão cair ou o role mudar com o app aberto.
 */
@Component({
  selector: "app-role-guard-page",
  imports: [RouterOutlet],
  templateUrl: "./role-guard.page.html",
  styleUrl: "./role-guard.page.scss",
})
export class RoleGuardPage {
  readonly roles = input.required<readonly UserRole[]>();

  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly allowed = computed(() => {
    const user = this.auth.user();
    return !!user && !this.auth.needsOnboarding() && this.roles().includes(user.role);
  });

  constructor() {
    effect(() => {
      if (this.allowed()) return;
      const user = this.auth.user();
      untracked(() => {
        if (!user) void this.router.navigateByUrl("/login", { replaceUrl: true });
        // Refaz o canMatch na mesma URL: onboarding, tela do novo role ou 404
        else
          void this.router.navigateByUrl(this.router.url, {
            onSameUrlNavigation: "reload",
            replaceUrl: true,
          });
      });
    });
  }
}
