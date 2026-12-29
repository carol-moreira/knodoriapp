import { Component, computed, input } from "@angular/core";
import type { Recurso } from "@/services/api.service";

type Fonte = Pick<Recurso<unknown>, "estado" | "recarregar">;

/**
 * Carregamento e erro de um recurso da API; com os dados prontos, mostra o conteúdo.
 *
 *   <app-estado-lista [de]="service.recurso"> ...lista ou vazio... </app-estado-lista>
 */
@Component({
  selector: "app-estado-lista",
  templateUrl: "./estado-lista.component.html",
  styleUrl: "./estado-lista.component.scss",
})
export class EstadoListaComponent {
  readonly de = input.required<Fonte | readonly Fonte[]>();

  private readonly todos = computed(() => [this.de()].flat() as Fonte[]);
  protected readonly estado = computed(() => {
    const estados = this.todos().map((r) => r.estado());
    if (estados.includes("erro")) return "erro";
    return estados.includes("carregando") ? "carregando" : "pronto";
  });

  protected recarregar(): void {
    for (const r of this.todos()) void r.recarregar();
  }
}
