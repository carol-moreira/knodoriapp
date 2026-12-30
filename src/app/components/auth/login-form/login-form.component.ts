import { Component, computed, inject, output, signal } from "@angular/core";
import { RouterLink } from "@angular/router";

import { isValidEmail, pareceEmail } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

import { inputValue } from "@/shared/dom";
import { inputCls, labelCls } from "../auth-form.styles";

@Component({
  selector: "app-login-form",
  imports: [IconeSolidoDirective, RouterLink],
  templateUrl: "./login-form.component.html",
  styleUrl: "./login-form.component.scss",
})
export class LoginFormComponent {
  readonly success = output<void>();

  private readonly auth = inject(AuthService);
  protected readonly labelCls = labelCls;
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;

  /** E-mail ou @. */
  protected readonly login = signal("");
  protected readonly password = signal("");
  protected readonly showPassword = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal("");

  // Erros de validação por campo
  protected readonly touched = signal({ login: false, password: false });
  private readonly loginValido = computed(() => {
    const v = this.login().trim();
    return pareceEmail(v) ? isValidEmail(v) : v.replace(/^@+/, "").length > 0;
  });
  protected readonly loginError = computed(() =>
    this.touched().login && !this.loginValido() ? "informe seu e-mail ou o seu @." : "",
  );
  protected readonly passwordError = computed(() =>
    this.touched().password && this.password().length < 8 ? "mínimo de 8 caracteres." : "",
  );

  protected readonly canSubmit = computed(
    () => this.loginValido() && this.password().length >= 8 && !this.loading(),
  );

  protected touch(field: "login" | "password"): void {
    this.touched.update((t) => ({ ...t, [field]: true }));
  }

  protected async handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    this.touched.set({ login: true, password: true });
    if (!this.canSubmit()) return;

    this.loading.set(true);
    this.error.set("");
    try {
      await this.auth.signInWithEmail(this.login().trim(), this.password());
      this.success.emit();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : "erro ao fazer login.");
    } finally {
      this.loading.set(false);
    }
  }
}
