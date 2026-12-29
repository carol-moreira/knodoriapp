import { Component, computed, inject } from "@angular/core";
import { MessageSquare, ShieldCheck, UserPlus } from "lucide-angular";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { UsuariosService } from "@/services/usuarios.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { fmtDate } from "../../admin/controle-usuarios/controle-usuarios.model";
import { PainelSectionComponent } from "./painel-section/painel-section.component";

/** Início do admin. Suporte ainda não tem origem: fica vazio. */
@Component({
  selector: "app-admin-dashboard",
  imports: [AvatarComponent, EstadoListaComponent, LinkPerfilComponent, PainelSectionComponent],
  templateUrl: "./admin-dashboard.component.html",
  styleUrl: "./admin-dashboard.component.scss",
})
export class AdminDashboardComponent {
  protected readonly auth = inject(AuthService);
  protected readonly usuarios = inject(UsuariosService);
  protected readonly comunidade = inject(ComunidadeService);

  protected readonly icons = { MessageSquare, ShieldCheck, UserPlus };
  protected readonly fmtDate = fmtDate;

  protected readonly gomsAtivas = computed(() =>
    this.usuarios.usuarios().filter((u) => u.role === "GOM" && u.status === "ATIVO"),
  );
}
