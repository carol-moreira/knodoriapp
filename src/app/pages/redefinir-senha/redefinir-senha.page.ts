import { Location } from "@angular/common";
import { Component, computed, inject, signal } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { CheckCircle2 } from "lucide-angular";
import { NovaSenhaCamposComponent } from "@/components/auth/nova-senha-campos/nova-senha-campos.component";
import { AuthService } from "@/services/auth.service";
import { IconDirective } from "@/shared/icon.directive";

/** Rota "/redefinir-senha#token=…" — destino do link enviado por e-mail. */
@Component({
  selector: "app-redefinir-senha-page",
  imports: [IconDirective, NovaSenhaCamposComponent, RouterLink],
  templateUrl: "./redefinir-senha.page.html",
  styleUrl: "./redefinir-senha.page.scss",
})
export class RedefinirSenhaPage {
  private readonly auth = inject(AuthService);

  protected readonly icons = { CheckCircle2 };
  protected readonly token =
    new URLSearchParams(inject(ActivatedRoute).snapshot.fragment ?? "").get("token") ?? "";

  protected readonly senha = signal("");
  protected readonly valida = signal(false);
  protected readonly enviou = signal(false);
  protected readonly salvando = signal(false);
  protected readonly pronta = signal(false);
  protected readonly erro = signal("");
  protected readonly podeSalvar = computed(() => this.valida() && !this.salvando());

  constructor() {
    // O token não fica na barra de endereço nem no histórico
    inject(Location).replaceState("/redefinir-senha");
  }

  protected async salvar(e: Event): Promise<void> {
    e.preventDefault();
    this.enviou.set(true);
    if (!this.podeSalvar()) return;
    this.salvando.set(true);
    this.erro.set("");
    try {
      await this.auth.redefinirSenha(this.token, this.senha());
      this.pronta.set(true);
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "não deu certo. tente novamente.");
    } finally {
      this.salvando.set(false);
    }
  }
}
