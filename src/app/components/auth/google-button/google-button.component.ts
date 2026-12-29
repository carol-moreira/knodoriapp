import { Component, inject, output, signal } from "@angular/core";
import { ActivatedRoute } from "@angular/router";
import { Loader2 } from "lucide-angular";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";

/** Códigos de ?erro= devolvidos pelo Worker em /api/auth/google/callback. */
const ERROS_GOOGLE: Record<string, string> = {
  google_cancelado: "login com google cancelado.",
  google_expirado: "o login com google expirou. tente de novo.",
  google_falhou: "não foi possível entrar com o google. tente de novo.",
  google_email: "sua conta google não tem um e-mail verificado.",
  google_indisponivel: "login com google ainda não está configurado.",
  conta_suspensa: "sua conta está suspensa. fale com o suporte da KNODORI.",
};

@Component({
  selector: "app-google-button",
  imports: [IconDirective],
  templateUrl: "./google-button.component.html",
  styleUrl: "./google-button.component.scss",
})
export class GoogleButtonComponent {
  /** Mantido por compatibilidade: o login com Google sai da página e volta já autenticado. */
  readonly success = output<void>();

  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute, { optional: true });

  protected readonly icons = { Loader2 };
  protected readonly loading = signal(false);
  protected readonly error = signal(this.erroDaUrl());

  protected handleClick(): void {
    this.loading.set(true);
    this.error.set("");
    // Navega para o Worker → Google; o botão fica em "conectando…" até a página sair
    this.auth.signInWithGoogle();
  }

  private erroDaUrl(): string {
    const codigo = this.route?.snapshot.queryParamMap.get("erro");
    return codigo ? (ERROS_GOOGLE[codigo] ?? ERROS_GOOGLE["google_falhou"]) : "";
  }
}
