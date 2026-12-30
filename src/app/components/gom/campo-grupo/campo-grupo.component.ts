import { Component, computed, inject, input, model } from "@angular/core";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { CORES_GRUPO, COR_META, regraDoGrupo, type CorGrupo, type Grupo } from "@/lib/grupos";
import { BancoItensService } from "@/services/banco-itens.service";
import { inputValue } from "@/shared/dom";

/** Grupo do item: a cor e as cores com que ele sai. */
@Component({
  selector: "app-campo-grupo",
  templateUrl: "./campo-grupo.component.html",
  styleUrl: "./campo-grupo.component.scss",
})
export class CampoGrupoComponent {
  readonly grupo = model.required<Grupo | null>();
  /** Nome do campo (leitor de tela). */
  readonly rotulo = input("grupo do item");
  /** Grupos dos outros itens do formulário: a mesma cor começa com a mesma regra. */
  readonly vizinhos = input<(Grupo | null)[]>([]);

  private readonly banco = inject(BancoItensService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly CORES = CORES_GRUPO;
  protected readonly META = COR_META;
  protected readonly regra = regraDoGrupo;
  protected readonly val = inputValue;
  protected readonly outras = computed(() => CORES_GRUPO.filter((c) => c !== this.grupo()?.cor));

  protected escolher(valor: string): void {
    if (!valor) {
      this.grupo.set(null);
      return;
    }
    const cor = valor as CorGrupo;
    const usados = [...this.vizinhos(), ...this.banco.itens().map((i) => i.grupo)];
    this.grupo.set({ cor, saiCom: usados.find((g) => g?.cor === cor)?.saiCom ?? [] });
  }

  protected alternar(cor: CorGrupo): void {
    const g = this.grupo();
    if (!g) return;
    const saiCom = CORES_GRUPO.filter((c) => (c === cor) !== g.saiCom.includes(c));
    this.grupo.set({ ...g, saiCom });
  }
}
