import { inject } from "@angular/core";
import { Router, type CanMatchFn } from "@angular/router";
import type { UserRole } from "@/lib/auth";
import { AuthService } from "./auth.service";

/**
 * A rota só casa para os roles informados. Espera a sessão inicial; sem sessão → /login; cadastro
 * incompleto → /onboarding; outro role → a rota não casa (próxima área ou a tela 404).
 */
export const paraRoles =
  (...roles: UserRole[]): CanMatchFn =>
  async () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    await auth.pronta;
    const user = auth.user();
    if (!user) return router.parseUrl("/login");
    if (auth.needsOnboarding()) return router.parseUrl("/onboarding");
    return roles.includes(user.role);
  };
