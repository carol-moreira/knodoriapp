import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import type { GlobalUser } from "@/lib/admin-types";
import { UsuariosService } from "@/services/usuarios.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import { DIALOG_CONTENT_CLS, DIALOG_OVERLAY_CLS } from "../controle-usuarios.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Modal de edição de nome/e-mail do usuário. */
@Component({
  selector: "app-edit-user-dialog",
  imports: [LinkPerfilComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./edit-user-dialog.component.html",
  styleUrl: "./edit-user-dialog.component.scss",
})
export class EditUserDialogComponent {
  readonly user = input.required<GlobalUser | null>();
  readonly closed = output<void>();

  private readonly usuarios = inject(UsuariosService);
  protected readonly overlayCls = DIALOG_OVERLAY_CLS;
  protected readonly contentCls = DIALOG_CONTENT_CLS;
  protected readonly val = inputValue;

  protected readonly nome = signal("");
  protected readonly email = signal("");
  protected readonly senha = signal("");
  /** Trocar o e-mail dá acesso à conta: o servidor pede a senha de admin. */
  protected readonly trocaEmail = computed(
    () => this.email().trim().toLowerCase() !== this.user()?.email.toLowerCase(),
  );
  protected readonly salvando = signal(false);
  protected readonly erro = signal("");
  protected readonly open = computed(() => !!this.user());

  constructor() {
    effect(() => {
      const user = this.user();
      if (user) {
        this.nome.set(user.nome);
        this.email.set(user.email);
        this.senha.set("");
        this.erro.set("");
      }
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected async handleSave(): Promise<void> {
    const user = this.user();
    if (!user || this.salvando()) return;
    this.salvando.set(true);
    this.erro.set("");
    try {
      await this.usuarios.editar(user.id, {
        nome: this.nome(),
        email: this.email(),
        ...(this.trocaEmail() ? { senha: this.senha() } : {}),
      });
      this.closed.emit();
    } catch (e) {
      this.erro.set(e instanceof Error ? e.message : "não deu para salvar.");
    } finally {
      this.salvando.set(false);
    }
  }
}
