import { Component, computed, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { SuporteService } from "@/services/suporte.service";
import { UsuariosService } from "@/services/usuarios.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { fmtDate } from "../../admin/controle-usuarios/controle-usuarios.model";
import { PainelSectionComponent } from "./painel-section/painel-section.component";

/** Início do admin. */
@Component({
  selector: "app-admin-dashboard",
  imports: [
    AvatarComponent,
    EstadoListaComponent,
    LinkPerfilComponent,
    PainelSectionComponent,
    RouterLink,
  ],
  templateUrl: "./admin-dashboard.component.html",
  styleUrl: "./admin-dashboard.component.scss",
})
export class AdminDashboardComponent {
  protected readonly auth = inject(AuthService);
  protected readonly usuarios = inject(UsuariosService);
  protected readonly comunidade = inject(ComunidadeService);
  protected readonly suporte = inject(SuporteService);
  protected readonly fmtDate = fmtDate;

  protected readonly gomsAtivas = computed(() =>
    this.usuarios.usuarios().filter((u) => u.role === "GOM" && u.status === "ATIVO"),
  );
}
