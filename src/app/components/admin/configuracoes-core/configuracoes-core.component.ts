import { Component, computed, inject } from "@angular/core";
import { AlertTriangle, Database, KeyRound, Wifi } from "lucide-angular";
import type { ChaveApi, DbStatus } from "@/lib/admin-types";
import { ApiService } from "@/services/api.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconDirective } from "@/shared/icon.directive";

function fmtDatetime(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Sistema (admin): banco, logs e chaves. Só o prefixo de cada chave chega ao navegador. */
@Component({
  selector: "app-configuracoes-core",
  imports: [EstadoListaComponent, IconDirective],
  templateUrl: "./configuracoes-core.component.html",
  styleUrl: "./configuracoes-core.component.scss",
})
export class ConfiguracoesCoreComponent {
  protected readonly sistema = inject(ApiService).recurso<{
    banco: DbStatus | null;
    chaves: ChaveApi[];
  }>("/api/admin/sistema", { banco: null, chaves: [] }, { roles: ["ADMIN"] });

  protected readonly icons = { AlertTriangle, Database, KeyRound, Wifi };
  protected readonly fmtDatetime = fmtDatetime;

  protected readonly stats = computed(() => {
    const s = this.sistema.valor().banco;
    if (!s) return [];
    return [
      { label: "latência", value: `${s.latenciaMs} ms`, sub: undefined },
      {
        label: "última migração",
        value: s.versaoMigracao ?? "—",
        sub: s.ultimaMigracao ? fmtDatetime(s.ultimaMigracao) : undefined,
      },
    ];
  });
}
