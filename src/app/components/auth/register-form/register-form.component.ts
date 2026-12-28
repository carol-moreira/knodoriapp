import { Component, computed, inject, output, signal } from "@angular/core";
import { AlertCircle, Loader2 } from "lucide-angular";
import { isValidEmail } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { inputCls, labelCls } from "../auth-form.styles";
import { NovaSenhaCamposComponent } from "../nova-senha-campos/nova-senha-campos.component";

@Component({
  selector: "app-register-form",
  imports: [IconDirective, NovaSenhaCamposComponent],
  templateUrl: "./register-form.component.html",
  styleUrl: "./register-form.component.scss",
})
export class RegisterFormComponent {
  readonly success = output<void>();

  private readonly auth = inject(AuthService);

  protected readonly icons = { AlertCircle, Loader2 };
  protected readonly labelCls = labelCls;
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;

  protected readonly email = signal("");
  protected readonly password = signal("");
  protected readonly senhaOk = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal("");

  protected readonly touched = signal({ email: false, password: false });

  protected readonly emailError = computed(() =>
    this.touched().email && !isValidEmail(this.email()) ? "e-mail inválido." : "",
  );

  protected readonly canSubmit = computed(
    () => isValidEmail(this.email()) && this.senhaOk() && !this.loading(),
  );

  protected touch(field: "email" | "password"): void {
    this.touched.update((t) => ({ ...t, [field]: true }));
  }

  protected async handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    this.touched.set({ email: true, password: true });
    if (!this.canSubmit()) return;

    this.loading.set(true);
    this.error.set("");
    try {
      await this.auth.signUpWithEmail(this.email(), this.password());
      this.success.emit();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : "erro ao criar conta.");
    } finally {
      this.loading.set(false);
    }
  }
}
