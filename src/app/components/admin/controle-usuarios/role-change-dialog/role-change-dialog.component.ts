import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import { CheckCircle2, X } from "lucide-angular";
import { UsuariosService } from "@/services/usuarios.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import {
  DIALOG_CONTENT_CLS,
  DIALOG_OVERLAY_CLS,
  ROLE_META,
  type PendingRoleChange,
} from "../controle-usuarios.model";

/** Modal de confirmação de cargo com senha de administrador. */
@Component({
  selector: "app-role-change-dialog",
  imports: [DialogComponent, IconDirective],
  templateUrl: "./role-change-dialog.component.html",
  styleUrl: "./role-change-dialog.component.scss",
})
export class RoleChangeDialogComponent {
  readonly pending = input.required<PendingRoleChange | null>();
  readonly closed = output<void>();

  private readonly usuarios = inject(UsuariosService);

  protected readonly icons = { CheckCircle2, X };
  protected readonly ROLE_META = ROLE_META;
  protected readonly overlayCls = DIALOG_OVERLAY_CLS;
  protected readonly contentCls = DIALOG_CONTENT_CLS;

  protected readonly senha = signal("");
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);
  protected readonly open = computed(() => !!this.pending());

  constructor() {
    effect(() => {
      if (this.pending()) {
        this.senha.set("");
        this.erro.set("");
      }
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected onSenhaInput(e: Event): void {
    this.senha.set(inputValue(e));
    this.erro.set("");
  }

  protected async handleConfirm(): Promise<void> {
    const pending = this.pending();
    if (!pending || this.salvando()) return;
    if (!this.senha().trim()) {
      this.erro.set("digite sua senha de administrador.");
      return;
    }
    this.salvando.set(true);
    try {
      await this.usuarios.alterarRole(pending.userId, pending.newRole, this.senha());
      this.closed.emit();
    } catch (e) {
      this.erro.set(e instanceof Error ? e.message : "não deu para alterar o cargo.");
    } finally {
      this.salvando.set(false);
    }
  }
}
