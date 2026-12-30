import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import type { ComunidadeAtiva } from "@/lib/admin-types";
import { ApiService } from "@/services/api.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { fmtDate } from "../controle-usuarios/controle-usuarios.model";

/**
 * Rota "/comunidades": as comunidades da plataforma, com quantas pessoas cada uma tem. A
 * administração acompanha e fala com quem é responsável; quem gere a comunidade é a GOM.
 */
@Component({
  selector: "app-comunidades-ativas",
  imports: [
    AvatarComponent,
    EstadoListaComponent,
    IconeSolidoDirective,
    LinkPerfilComponent,
    RouterLink,
  ],
  templateUrl: "./comunidades-ativas.component.html",
  styleUrl: "./comunidades-ativas.component.scss",
})
export class ComunidadesAtivasComponent {
  protected readonly recurso = inject(ApiService).recurso<ComunidadeAtiva[]>(
    "/api/admin/comunidades-ativas",
    [],
    { roles: ["ADMIN"] },
  );
  protected readonly val = inputValue;
  protected readonly fmtDate = fmtDate;
  protected readonly busca = signal("");

  protected readonly lista = computed(() => {
    const termo = this.busca().trim().toLowerCase();
    return this.recurso
      .valor()
      .filter((c) =>
        [c.nome, c.responsavel.nome, c.responsavel.username].some((t) =>
          t.toLowerCase().includes(termo),
        ),
      );
  });

  protected numeros(c: ComunidadeAtiva): { valor: number; rotulo: string }[] {
    return [
      { valor: c.joiners, rotulo: c.joiners === 1 ? "joiner" : "joiners" },
      { valor: c.admins, rotulo: c.admins === 1 ? "admin" : "admins" },
      { valor: c.cegsAbertas, rotulo: c.cegsAbertas === 1 ? "CEG ativa" : "CEGs ativas" },
    ];
  }
}
