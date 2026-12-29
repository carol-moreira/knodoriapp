import { Component, computed, inject, signal } from "@angular/core";
import { AuthService } from "@/services/auth.service";
import { AceiteCamposComponent } from "../aceite-campos/aceite-campos.component";
import { MeusDadosComponent } from "../meus-dados/meus-dados.component";

/** Conta antiga, versão nova dos documentos ou quem acabou de virar GOM: falta o aceite. */
@Component({
  selector: "app-aceite-screen",
  imports: [AceiteCamposComponent, MeusDadosComponent],
  templateUrl: "./aceite-screen.component.html",
  styleUrl: "./aceite-screen.component.scss",
})
export class AceiteScreenComponent {
  private readonly auth = inject(AuthService);

  protected readonly documentos = computed(() => this.auth.user()?.aceitesPendentes ?? []);
  protected readonly aceito = signal(false);
  protected readonly enviando = signal(false);
  protected readonly erro = signal("");
  protected readonly naoAceita = signal(false);

  protected async continuar(): Promise<void> {
    if (!this.aceito() || this.enviando()) return;
    this.enviando.set(true);
    this.erro.set("");
    try {
      await this.auth.aceitarDocumentos();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.enviando.set(false);
    }
  }

  protected sair(): void {
    void this.auth.signOut();
  }
}
