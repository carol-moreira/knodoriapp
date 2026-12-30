import { Component, computed, inject, signal } from "@angular/core";
import type { GlobalUser } from "@/lib/admin-types";
import type { UserRole } from "@/lib/auth";
import { UsuariosService } from "@/services/usuarios.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import {
  PAPEL_META,
  ROLE_META,
  ROLE_OPTIONS,
  STATUS_META,
  fmtDate,
  type PendingRoleChange,
} from "./controle-usuarios.model";
import { CadastrosComunidadeComponent } from "../cadastros-comunidade/cadastros-comunidade.component";
import { SolicitacoesModeracaoComponent } from "../solicitacoes-moderacao/solicitacoes-moderacao.component";
import { EditUserDialogComponent } from "./edit-user-dialog/edit-user-dialog.component";
import { RoleChangeDialogComponent } from "./role-change-dialog/role-change-dialog.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

type RoleFilter = UserRole | "TODOS";

/** Quem é da equipe em uma comunidade e joiner em outra conta nos dois filtros. */
const temCargo = (u: GlobalUser, cargo: UserRole): boolean =>
  u.role === cargo ||
  (cargo === "JOINER" && u.role === "GOM" && u.vinculos.some((v) => v.papel === "JOINER"));

@Component({
  selector: "app-controle-usuarios",
  imports: [
    CadastrosComunidadeComponent,
    AvatarComponent,
    EstadoListaComponent,
    LinkPerfilComponent,
    IconeSolidoDirective,
    EditUserDialogComponent,
    RoleChangeDialogComponent,
    SolicitacoesModeracaoComponent,
  ],
  templateUrl: "./controle-usuarios.component.html",
  styleUrl: "./controle-usuarios.component.scss",
})
export class ControleUsuariosComponent {
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly usuarios = inject(UsuariosService);
  protected readonly ROLE_META = ROLE_META;
  protected readonly PAPEL_META = PAPEL_META;
  protected readonly STATUS_META = STATUS_META;
  protected readonly roleOptions = ROLE_OPTIONS;
  protected readonly roleFilters: RoleFilter[] = ["TODOS", "ADMIN", "GOM", "JOINER"];
  protected readonly fmtDate = fmtDate;
  protected readonly val = inputValue;

  protected readonly lista = this.usuarios.usuarios;
  protected readonly search = signal("");
  protected readonly filtroRole = signal<RoleFilter>("TODOS");
  protected readonly editTarget = signal<GlobalUser | null>(null);
  protected readonly pendingRoleChange = signal<PendingRoleChange | null>(null);

  protected readonly filtrados = computed(() => {
    const q = this.search().toLowerCase();
    const filtro = this.filtroRole();
    return this.lista().filter((u) => {
      const matchQ =
        !q ||
        u.nome.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.vinculos.some((v) => v.comunidade.toLowerCase().includes(q));
      const matchRole = filtro === "TODOS" || temCargo(u, filtro);
      return matchQ && matchRole;
    });
  });

  protected readonly contadores = computed<Record<RoleFilter, number>>(() => {
    const us = this.lista();
    return {
      TODOS: us.length,
      ADMIN: us.filter((u) => temCargo(u, "ADMIN")).length,
      GOM: us.filter((u) => temCargo(u, "GOM")).length,
      JOINER: us.filter((u) => temCargo(u, "JOINER")).length,
    };
  });

  protected filterClass(r: RoleFilter): string {
    return `flex shrink-0 items-center gap-1.5 rounded-pill px-3 py-1.5 text-xs font-semibold transition-all ${
      this.filtroRole() === r
        ? "bg-primary text-primary-foreground shadow-sm"
        : "text-foreground/60 hover:text-foreground hover:bg-background/60"
    }`;
  }

  protected filterCountClass(r: RoleFilter): string {
    return `rounded-pill px-1.5 py-0.5 text-[10px] font-bold ${
      this.filtroRole() === r ? "bg-white/20" : "bg-muted text-muted-foreground"
    }`;
  }

  /** Contas de admin não mudam de cargo nem de status por aqui (o servidor também recusa). */
  protected isSelf(user: GlobalUser): boolean {
    return user.role === "ADMIN";
  }

  // ── Ações ──────────────────────────────────────────────────────────────────

  /** Banir pede confirmação; reativar é direto. */
  protected async toggleStatus(user: GlobalUser): Promise<void> {
    if (user.status === "ATIVO") {
      const ok = await this.confirm.confirmar({
        titulo: `banir ${user.nome}?`,
        mensagem: `${user.username} perde o acesso ao app até a conta ser reativada.`,
        confirmar: "banir",
        icone: "forbid",
      });
      if (!ok) return;
    }
    await this.avisos.tentar(
      this.usuarios.alterarStatus(user.id, user.status === "ATIVO" ? "SUSPENSO" : "ATIVO"),
    );
  }

  /**
   * Select controlado: o valor fica travado no cargo atual até a confirmação
   * por senha. O DOM é revertido imediatamente e a troca vai para o diálogo.
   */
  protected onRoleSelect(user: GlobalUser, e: Event): void {
    const select = e.target as HTMLSelectElement;
    const newRole = select.value as UserRole;
    select.value = user.role;
    if (newRole !== user.role) {
      this.pendingRoleChange.set({
        userId: user.id,
        userName: user.nome,
        currentRole: user.role,
        newRole,
      });
    }
  }
}
