import { Component, computed, input, model, signal } from "@angular/core";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { GRUPOS_KPOP, MAX_GRUPO_KPOP, ehGrupoPronto, normalizarGrupoKpop } from "@/lib/grupos-kpop";
import { inputValue } from "@/shared/dom";

const OUTROS = "-outros-";

/** Grupo de k-pop do item. null = sem grupo; "" = "outros" ainda sem o nome (erroGrupoKpop recusa). */
@Component({
  selector: "app-campo-grupo-kpop",
  templateUrl: "./campo-grupo-kpop.component.html",
  styleUrl: "./campo-grupo-kpop.component.scss",
})
export class CampoGrupoKpopComponent {
  readonly grupo = model.required<string | null>();
  /** Nome do campo (leitor de tela). */
  readonly rotulo = input("grupo do item");

  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly GRUPOS = GRUPOS_KPOP;
  protected readonly MAX = MAX_GRUPO_KPOP;
  protected readonly OUTROS = OUTROS;
  protected readonly val = inputValue;
  /** Enquanto a pessoa digita, "bts" pode ser o começo de outro nome: só vira a opção ao sair. */
  private readonly digitando = signal(false);
  protected readonly outros = computed(
    () => this.grupo() !== null && (this.digitando() || !ehGrupoPronto(this.grupo())),
  );

  protected escolher(valor: string): void {
    this.digitando.set(valor === OUTROS);
    this.grupo.set(valor === OUTROS ? "" : valor || null);
  }

  protected digitar(nome: string): void {
    this.digitando.set(true);
    this.grupo.set(nome);
  }

  protected sair(): void {
    this.digitando.set(false);
    this.grupo.update((g) => g && normalizarGrupoKpop(g));
  }
}
