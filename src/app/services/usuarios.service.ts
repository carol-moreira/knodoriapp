import { Injectable, inject } from "@angular/core";
import type { GlobalUser, UserStatus } from "@/lib/admin-types";
import type { UserRole } from "@/lib/auth";
import { ApiService } from "./api.service";

/** Usuários da plataforma (visão do admin). O status e o role valem no servidor. */
@Injectable({ providedIn: "root" })
export class UsuariosService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<GlobalUser[]>("/api/admin/usuarios", [], {
    roles: ["ADMIN"],
  });
  readonly usuarios = this.recurso.valor;

  alterarStatus(id: string, status: UserStatus): Promise<void> {
    return this.aplicar(
      this.api.post<GlobalUser>(`/api/admin/usuarios/${encodeURIComponent(id)}/status`, { status }),
    );
  }

  /** Exige a senha da própria admin, conferida no servidor. */
  alterarRole(id: string, role: UserRole, senha: string): Promise<void> {
    return this.aplicar(
      this.api.post<GlobalUser>(`/api/admin/usuarios/${encodeURIComponent(id)}/role`, {
        role,
        senha,
      }),
    );
  }

  /** Trocar o e-mail exige a senha da própria admin, conferida no servidor. */
  editar(
    id: string,
    dados: Pick<GlobalUser, "nome" | "email"> & { senha?: string },
  ): Promise<void> {
    return this.aplicar(
      this.api.patch<GlobalUser>(`/api/admin/usuarios/${encodeURIComponent(id)}`, dados),
    );
  }

  /** CEGs ligadas à pessoa (GOM: da comunidade; joiner: em que tem itens). */
  cegsDe(id: string): Promise<{ id: string; nome: string; status: string }[]> {
    return this.api.get(`/api/admin/usuarios/${encodeURIComponent(id)}/cegs`);
  }

  private async aplicar(pedido: Promise<GlobalUser>): Promise<void> {
    const novo = await pedido;
    this.recurso.ajustar((us) => us.map((u) => (u.id === novo.id ? novo : u)));
  }
}
