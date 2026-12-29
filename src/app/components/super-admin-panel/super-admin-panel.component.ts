// =====================================================================
// SUPER ADMIN PANEL — Gerenciamento Global do Sistema
// Sidebar + Cards de métricas + DataTable global de usuários
// =====================================================================
import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import {
  Ban,
  Eye,
  Globe2,
  LayoutDashboard,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  UserCog,
  Users,
  X,
} from "lucide-angular";
import type { GlobalUser } from "@/lib/admin-types";
import { ApiService } from "@/services/api.service";
import { UsuariosService } from "@/services/usuarios.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { fmtDate } from "../admin/controle-usuarios/controle-usuarios.model";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";

type Role = "GOM" | "JOINER";
type CegDaPessoa = Awaited<ReturnType<UsuariosService["cegsDe"]>>[number];

const SIDEBAR = [
  { id: "dashboard", label: "dashboard", icon: LayoutDashboard },
  { id: "goms", label: "gerenciar GOMs", icon: UserCog },
  { id: "joiners", label: "gerenciar joiners", icon: Users },
  { id: "cegs", label: "todas CEGs global", icon: Globe2 },
  { id: "disputas", label: "moderação de disputas", icon: ShieldAlert },
  { id: "config", label: "configurações do sistema", icon: Settings2 },
] as const;

type SidebarId = (typeof SIDEBAR)[number]["id"];
type RoleFilter = Role | "ALL";

@Component({
  selector: "app-super-admin-panel",
  imports: [RouterLink, EstadoListaComponent, LinkPerfilComponent, AvatarComponent, IconDirective],
  templateUrl: "./super-admin-panel.component.html",
  styleUrl: "./super-admin-panel.component.scss",
})
export class SuperAdminPanelComponent {
  protected readonly usuarios = inject(UsuariosService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly sistema = inject(ApiService).recurso(
    "/api/admin/sistema",
    { cegsAtivas: 0 },
    { roles: ["ADMIN"] },
  );
  protected readonly fmtDate = fmtDate;

  protected readonly icons = { Ban, Eye, Globe2, Plus, RotateCcw, Search, UserCog, Users, X };
  protected readonly sidebar = SIDEBAR;
  protected readonly roleFilters: RoleFilter[] = ["ALL", "GOM", "JOINER"];
  protected readonly val = inputValue;

  protected readonly active = signal<SidebarId>("dashboard");
  /** Contas de admin ficam só em /usuarios. */
  protected readonly users = computed(() =>
    this.usuarios.usuarios().filter((u) => u.role !== "ADMIN"),
  );
  protected readonly q = signal("");
  protected readonly roleFilter = signal<RoleFilter>("ALL");
  protected readonly selected = signal<GlobalUser | null>(null);
  /** CEGs da pessoa aberta no modal; null enquanto carrega. */
  protected readonly cegs = signal<CegDaPessoa[] | null>(null);

  // Filtra a tabela conforme a sessão do menu lateral
  protected readonly filtered = computed(() => {
    let base = this.users();
    const active = this.active();
    const roleFilter = this.roleFilter();
    const q = this.q().toLowerCase();
    if (active === "goms") base = base.filter((u) => u.role === "GOM");
    if (active === "joiners") base = base.filter((u) => u.role === "JOINER");
    if (roleFilter !== "ALL") base = base.filter((u) => u.role === roleFilter);
    return base.filter(
      (u) => u.username.toLowerCase().includes(q) || u.nome.toLowerCase().includes(q),
    );
  });

  protected readonly metricas = computed(() => {
    const users = this.users();
    return [
      {
        icon: UserCog,
        label: "GOMs registradas",
        value: users.filter((u) => u.role === "GOM").length,
      },
      {
        icon: Users,
        label: "joiners ativos",
        value: users.filter((u) => u.role === "JOINER" && u.status === "ATIVO").length,
      },
      {
        icon: Globe2,
        label: "CEGs ativas (global)",
        value: this.sistema.valor().cegsAtivas,
      },
    ];
  });

  protected async verCegs(u: GlobalUser): Promise<void> {
    this.cegs.set(null);
    this.selected.set(u);
    const ok = await this.avisos.tentar(
      this.usuarios.cegsDe(u.id).then((c) => this.selected() === u && this.cegs.set(c)),
    );
    if (!ok) this.selected.set(null);
  }

  protected async toggleStatus(u: GlobalUser): Promise<void> {
    const suspender = u.status === "ATIVO";
    if (suspender) {
      const ok = await this.confirm.confirmar({
        titulo: `suspender ${u.nome}?`,
        mensagem: `${u.username} perde o acesso ao app até ser reativada.`,
        confirmar: "suspender",
        icone: Ban,
      });
      if (!ok) return;
    }
    await this.avisos.tentar(this.usuarios.alterarStatus(u.id, suspender ? "SUSPENSO" : "ATIVO"));
  }

  protected sidebarClass(id: SidebarId): string {
    return `flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
      this.active() === id
        ? "bg-primary text-primary-foreground shadow"
        : "text-foreground/70 hover:bg-muted"
    }`;
  }

  protected roleFilterClass(r: RoleFilter): string {
    return `rounded-pill px-4 py-2 text-xs font-semibold transition ${
      this.roleFilter() === r
        ? "bg-primary text-primary-foreground shadow"
        : "bg-muted text-foreground/70 hover:bg-primary/10 hover:text-primary"
    }`;
  }
}
