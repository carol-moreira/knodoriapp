import { Component, computed, inject, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { Download, ShieldCheck } from "lucide-angular";
import { AuthService } from "@/services/auth.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { IconDirective } from "@/shared/icon.directive";
import { inputCls } from "../auth-form.styles";

/** Privacidade da própria conta: documentos, cópia dos dados e exclusão. */
@Component({
  selector: "app-meus-dados",
  imports: [IconDirective, RouterLink],
  templateUrl: "./meus-dados.component.html",
  styleUrl: "./meus-dados.component.scss",
})
export class MeusDadosComponent {
  protected readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);

  protected readonly icons = { Download, ShieldCheck };
  protected readonly inputCls = inputCls;
  protected readonly val = inputValue;
  protected readonly temSenha = computed(() => !!this.auth.user()?.temSenha);

  protected readonly baixando = signal(false);
  protected readonly erroBaixar = signal("");

  /** null = formulário fechado; lista = o que impede a exclusão. */
  protected readonly pendencias = signal<string[] | null>(null);
  protected readonly senha = signal("");
  protected readonly ocupado = signal(false);
  protected readonly erro = signal("");

  protected async baixar(): Promise<void> {
    if (this.baixando()) return;
    this.baixando.set(true);
    this.erroBaixar.set("");
    try {
      const url = URL.createObjectURL(await this.auth.baixarDados());
      const a = document.createElement("a");
      a.href = url;
      a.download = `knodori-meus-dados-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      this.erroBaixar.set((e as Error).message);
    } finally {
      this.baixando.set(false);
    }
  }

  protected async abrirExclusao(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.erro.set("");
    this.senha.set("");
    try {
      this.pendencias.set((await this.auth.situacaoExclusao()).pendencias);
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async excluir(e: Event): Promise<void> {
    e.preventDefault();
    if (this.ocupado() || (this.temSenha() && !this.senha())) return;
    const ok = await this.confirm.confirmar({
      titulo: "excluir sua conta para sempre?",
      mensagem: "seu perfil, seus endereços e suas mensagens são apagados. não dá para desfazer.",
      confirmar: "excluir conta",
    });
    if (!ok) return;
    this.ocupado.set(true);
    this.erro.set("");
    try {
      await this.auth.excluirConta(this.senha());
      await this.router.navigateByUrl("/login", { replaceUrl: true });
    } catch (err) {
      this.erro.set((err as Error).message);
    } finally {
      this.ocupado.set(false);
    }
  }
}
