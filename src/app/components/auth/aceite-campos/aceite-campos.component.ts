import { Component, computed, effect, input, output, signal } from "@angular/core";
import type { DocumentoAceite } from "@/lib/legal";

/** Caixas de aceite dos documentos pedidos. Os links abrem em outra aba para não perder o formulário. */
@Component({
  selector: "app-aceite-campos",
  templateUrl: "./aceite-campos.component.html",
  styleUrl: "./aceite-campos.component.scss",
})
export class AceiteCamposComponent {
  readonly documentos = input.required<readonly DocumentoAceite[]>();
  /** True quando tudo o que foi pedido está marcado. */
  readonly aceitoChange = output<boolean>();

  protected readonly termos = signal(false);
  protected readonly idade = signal(false);
  protected readonly gom = signal(false);

  private readonly aceito = computed(() =>
    this.documentos().every((d) => (d === "GOM" ? this.gom() : this.termos() && this.idade())),
  );

  constructor() {
    effect(() => this.aceitoChange.emit(this.aceito()));
  }

  protected marcado(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }
}
