import { Component, computed, inject, output, signal } from "@angular/core";
import { AlertCircle, Loader2 } from "lucide-angular";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { inputCls, labelCls } from "../auth-form.styles";
import { NovaSenhaCamposComponent } from "../nova-senha-campos/nova-senha-campos.component";

/** Cria a senha da conta logada ou, se ela já tem uma, troca (pedindo a atual). */
@Component({
  selector: "app-senha-form",
  imports: [IconDirective, NovaSenhaCamposComponent],
  templateUrl: "./senha-form.component.html",
  styleUrl: "./senha-form.component.scss",
})
export class SenhaFormComponent {
  readonly salva = output<void>();

  private readonly auth = inject(AuthService);

  protected readonly icons = { AlertCircle, Loader2 };
  protected readonly inputCls = inputCls;
  protected readonly labelCls = labelCls;
  protected readonly val = inputValue;

  /** Fixo na abertura: ao criar a senha, o campo "atual" não aparece no meio do envio. */
  protected readonly temSenha = this.auth.user()?.temSenha ?? false;
  protected readonly email = this.auth.user()?.email ?? "";

  protected readonly atual = signal("");
  protected readonly nova = signal("");
  protected readonly novaOk = signal(false);
  protected readonly enviou = signal(false);
  protected readonly salvando = signal(false);
  protected readonly erro = signal("");

  protected readonly podeSalvar = computed(
    () => this.novaOk() && (!this.temSenha || !!this.atual()) && !this.salvando(),
  );

  protected async salvar(e: Event): Promise<void> {
    e.preventDefault();
    this.enviou.set(true);
    if (!this.podeSalvar()) return;
    this.salvando.set(true);
    this.erro.set("");
    try {
      await this.auth.salvarSenha(this.nova(), this.temSenha ? this.atual() : undefined);
      this.salva.emit();
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "erro ao salvar a senha.");
    } finally {
      this.salvando.set(false);
    }
  }
}
