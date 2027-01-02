import { CampoGrupoKpopComponent } from "@/components/gom/campo-grupo-kpop/campo-grupo-kpop.component";
import { CampoGrupoComponent } from "@/components/gom/campo-grupo/campo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { erroGrupoKpop } from "@/lib/grupos-kpop";
import { Component, computed, inject, output, signal } from "@angular/core";
import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import { INPUT_CLS, brl } from "@/components/gom/gerenciamento-cegs/cegs.model";
import {
  ColarListaModalComponent,
  type ItemColado,
} from "@/components/gom/gerenciamento-cegs/colar-lista-modal/colar-lista-modal.component";
import { CEG_STATUS_META, STATUS_AVULSO, type AvulsoStatus } from "@/lib/ceg-status";
import { CATEGORIAS, MAX_ITENS_POR_VEZ } from "@/lib/colar-lista";
import type { ItemKey } from "@/lib/gom-types";
import { BancoItensService } from "@/services/banco-itens.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import {
  EscolherImagensComponent,
  type ImagemEscolhida,
} from "@/shared/escolher-imagens/escolher-imagens.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";

interface LinhaItem {
  key: number;
  nome: string;
  valor: number;
  categoria: ItemKey | "";
  tags: string[];
  grupo: Grupo | null;
  grupoKpop: string | null;
  notas: string;
  fotos: ImagemEscolhida[];
}

const linhaVazia = (key: number): LinhaItem => ({
  key,
  nome: "",
  valor: 0,
  categoria: "",
  tags: [],
  grupo: null,
  grupoKpop: null,
  notas: "",
  fotos: [],
});

const preenchida = (i: LinhaItem) =>
  !!(
    i.nome.trim() ||
    i.valor > 0 ||
    i.notas.trim() ||
    i.tags.length ||
    i.categoria ||
    i.grupo ||
    i.grupoKpop !== null ||
    i.fotos.length
  );

/**
 * Cadastro no banco de um ou mais itens de uma vez, com a mesma lista da "nova CEG". O status e a
 * vitrine valem para todos; depois cada um muda no seu cadastro.
 */
@Component({
  selector: "app-novos-itens-modal",
  imports: [
    CampoGrupoComponent,
    CampoGrupoKpopComponent,
    CampoTagsComponent,
    ColarListaModalComponent,
    DialogComponent,
    EscolherImagensComponent,
    IconeSolidoDirective,
    NumberValueDirective,
  ],
  templateUrl: "./novos-itens-modal.component.html",
  styleUrl: "./novos-itens-modal.component.scss",
})
export class NovosItensModalComponent {
  readonly closed = output<void>();

  private readonly banco = inject(BancoItensService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly STATUS = STATUS_AVULSO;
  protected readonly categorias = CATEGORIAS;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  private proximaKey = 1;
  protected readonly itens = signal<LinhaItem[]>([linhaVazia(0)]);
  protected readonly etapa = signal<AvulsoStatus>("DISPONIVEL");
  protected readonly naVitrine = signal(true);
  /** Mesma cor, mesma regra: o último usado serve de sugestão. */
  protected readonly grupos = computed(() =>
    this.itens()
      .map((i) => i.grupo)
      .reverse(),
  );
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  /** As linhas totalmente vazias são ignoradas. */
  private readonly preenchidos = computed(() => this.itens().filter(preenchida));
  protected readonly colarOpen = signal(false);
  protected readonly vagas = computed(() => MAX_ITENS_POR_VEZ - this.preenchidos().length);
  protected readonly resumo = computed(() => ({
    qtd: this.preenchidos().length,
    total: this.preenchidos().reduce((s, i) => s + (i.valor || 0), 0),
  }));

  protected adicionarLinha(): void {
    this.itens.update((prev) => [...prev, linhaVazia(this.proximaKey++)]);
  }

  protected atualizarLinha(key: number, patch: Partial<LinhaItem>): void {
    this.itens.update((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  /** A lista colada entra depois do que já foi preenchido; as linhas vazias dão lugar a ela. */
  protected readonly incluirColados = async (novos: ItemColado[]): Promise<string | null> => {
    this.itens.set([
      ...this.preenchidos(),
      ...novos.map(({ nome, valor, categoria, tags }) => ({
        ...linhaVazia(this.proximaKey++),
        nome,
        valor,
        categoria: categoria ?? ("" as const),
        tags: tags ?? [],
      })),
    ]);
    this.erro.set("");
    return null;
  };

  protected async removerLinha(linha: LinhaItem): Promise<void> {
    if (preenchida(linha)) {
      const titulo = `excluir ${linha.nome.trim() || "o item"} da lista?`;
      if (!(await this.confirm.confirmar({ titulo }))) return;
    }
    this.itens.update((prev) => {
      const resto = prev.filter((i) => i.key !== linha.key);
      return resto.length > 0 ? resto : [linhaVazia(this.proximaKey++)];
    });
  }

  private validar(): string | null {
    const itens = this.preenchidos();
    if (itens.length === 0) return "preencha pelo menos um item.";
    if (itens.length > MAX_ITENS_POR_VEZ) {
      return `são ${MAX_ITENS_POR_VEZ} itens no máximo por vez.`;
    }
    for (const [n, i] of itens.entries()) {
      const linha = itens.length > 1 ? `item ${n + 1}: ` : "";
      if (!i.nome.trim()) return `${linha}dê um nome para o item.`;
      if (!(i.valor > 0)) return `${linha}informe um valor maior que zero.`;
      const grupo = erroGrupoKpop(i.grupoKpop);
      if (grupo) return linha + grupo;
    }
    return null;
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const invalido = this.validar();
    this.erro.set(invalido ?? "");
    if (invalido) return;

    const itens = this.preenchidos();
    this.salvando.set(true);
    try {
      const criados = await this.banco.adicionar(
        itens.map(({ nome, valor, categoria, tags, grupo, grupoKpop, notas }) => ({
          nome,
          valor,
          categoria: categoria || undefined,
          tags,
          grupo,
          grupoKpop,
          notas,
          naVitrine: this.naVitrine(),
          etapa: this.etapa(),
        })),
      );
      // Os itens já existem: repetir o cadastro criaria outros
      const semFoto: string[] = [];
      for (const [n, { fotos }] of itens.entries()) {
        if (!fotos.length) continue;
        await this.banco
          .incluirFotos(
            criados[n].id,
            fotos.map((f) => f.arquivo),
          )
          .catch(() => semFoto.push(criados[n].codigo));
      }
      if (semFoto.length) {
        this.avisos.mostrar(
          `o cadastro deu certo, mas faltaram fotos de ${semFoto.join(", ")}. inclua de novo em editar.`,
        );
      } else {
        this.avisos.sucesso({
          titulo: criados.length === 1 ? "item cadastrado" : `${criados.length} itens cadastrados`,
          icone: "box",
        });
      }
      this.closed.emit();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.salvando.set(false);
    }
  }
}
