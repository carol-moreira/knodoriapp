import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { IconeAnimadoComponent } from "@/shared/icone-animado/icone-animado.component";
import { inputCls, labelCls } from "@/components/auth/auth-form.styles";
import { isValidEmail } from "@/lib/auth";
import { AuthService } from "@/services/auth.service";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** Rota "/esqueci-senha" — pede o link de recuperação por e-mail. */
@Component({
  selector: "app-esqueci-senha-page",
  imports: [IconeAnimadoComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./esqueci-senha.page.html",
  styleUrl: "./esqueci-senha.page.scss",
})
export class EsqueciSenhaPage {
  private readonly auth = inject(AuthService);
  protected readonly inputCls = inputCls;
  protected readonly labelCls = labelCls;
  protected readonly val = inputValue;

  protected readonly email = signal("");
  protected readonly enviando = signal(false);
  protected readonly enviado = signal(false);
  protected readonly erro = signal("");
  protected readonly podeEnviar = computed(() => isValidEmail(this.email()) && !this.enviando());

  protected async enviar(e: Event): Promise<void> {
    e.preventDefault();
    if (!this.podeEnviar()) return;
    this.enviando.set(true);
    this.erro.set("");
    try {
      await this.auth.pedirNovaSenha(this.email().trim());
      this.enviado.set(true);
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "não deu certo. tente novamente.");
    } finally {
      this.enviando.set(false);
    }
  }
}
