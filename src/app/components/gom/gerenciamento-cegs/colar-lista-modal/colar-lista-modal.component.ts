import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import { MAX_TAGS, juntarTags } from "@/lib/tags";
import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import {
  CATEGORIAS,
  MAX_ITENS_POR_VEZ,
  errosDaLista,
  lerLista,
  lerValor,
  type LinhaColada,
} from "@/lib/colar-lista";
import type { ItemKey } from "@/lib/gom-types";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS, brl } from "../cegs.model";

/** Item pronto para entrar na CEG ou no banco. */
export interface ItemColado {
  /** Vazio com `semCodigo`. */
  codigo: string;
  nome: string;
  valor: number;
  categoria?: ItemKey;
  tags?: string[];
}

/**
 * Vários itens de uma vez: a pessoa cola a lista (um item por linha), confere e corrige na prévia
 * e só então inclui. Usado na CEG nova, no inventário de uma CEG que já existe e no
 * banco de itens.
 */
@Component({
  selector: "app-colar-lista-modal",
  imports: [CampoTagsComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./colar-lista-modal.component.html",
  styleUrl: "./colar-lista-modal.component.scss",
})
export class ColarListaModalComponent {
  readonly open = input.required<boolean>();
  /** Banco de itens: o código é gerado ao salvar. */
  readonly semCodigo = input(false);
  /** Códigos que a CEG já tem. */
  readonly existentes = input<string[]>([]);
  /** Quantos itens ainda cabem. */
  readonly vagas = input(MAX_ITENS_POR_VEZ);
  /** Inclui os itens; devolve o motivo se não deu certo. */
  readonly incluir = input.required<(itens: ItemColado[]) => Promise<string | null>>();
  readonly closed = output<void>();

  private readonly confirm = inject(ConfirmService);
  protected readonly EXEMPLO =
    "01, photocard Jimin, 25\n02, photocard Wonwoo, 25,90\n03, álbum lacrado, R$ 120, álbum";
  protected readonly EXEMPLO_SEM_CODIGO =
    "photocard Jimin, 25\nphotocard Wonwoo, 25,90\nálbum lacrado, R$ 120, álbum";
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly categorias = CATEGORIAS;
  protected readonly val = inputValue;

  protected readonly texto = signal("");
  /** null = ainda no campo de colar. */
  protected readonly linhas = signal<(LinhaColada & { key: number })[] | null>(null);
  /** Entram em todos os itens da lista, junto com as de cada linha. */
  protected readonly tagsDeTodos = signal<string[]>([]);
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  protected readonly erros = computed(() =>
    errosDaLista(this.linhas() ?? [], this.existentes(), this.semCodigo()),
  );
  protected readonly comErro = computed(() => this.erros().filter(Boolean).length);
  protected readonly excesso = computed(() => (this.linhas()?.length ?? 0) - this.vagas());
  protected readonly total = computed(() =>
    brl((this.linhas() ?? []).reduce((s, l) => s + (lerValor(l.valor) ?? 0), 0)),
  );

  constructor() {
    effect(() => {
      if (!this.open()) return;
      this.texto.set("");
      this.linhas.set(null);
      this.tagsDeTodos.set([]);
      this.erro.set("");
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected conferir(): void {
    const linhas = lerLista(this.texto(), this.semCodigo());
    this.erro.set(linhas.length ? "" : "cole pelo menos um item, um por linha.");
    if (linhas.length) this.linhas.set(linhas.map((l, key) => ({ ...l, key })));
  }

  protected mudar(key: number, patch: Partial<LinhaColada>): void {
    this.linhas.update((l) => l && l.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  }

  protected mudarCategoria(key: number, valor: string): void {
    this.mudar(key, { categoria: valor as ItemKey | "", categoriaDesconhecida: undefined });
  }

  protected categoriaParaTodos(valor: string): void {
    this.linhas.update(
      (l) =>
        l &&
        l.map((x) => ({
          ...x,
          categoria: valor as ItemKey | "",
          categoriaDesconhecida: undefined,
        })),
    );
  }

  protected async remover({ key, codigo, nome }: LinhaColada & { key: number }): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `tirar ${codigo.trim() ? `o #${codigo.trim()}` : nome.trim() || "o item"} da lista?`,
      confirmar: "tirar",
    });
    if (!ok) return;
    this.linhas.update((l) => {
      const resto = l?.filter((x) => x.key !== key) ?? [];
      return resto.length ? resto : null;
    });
  }

  protected async salvar(): Promise<void> {
    const linhas = this.linhas();
    if (!linhas || this.salvando() || this.comErro() || this.excesso() > 0) return;
    this.salvando.set(true);
    const erro = await this.incluir()(
      linhas.map((l) => ({
        codigo: l.codigo.trim(),
        nome: l.nome.trim(),
        valor: lerValor(l.valor)!,
        categoria: l.categoria || undefined,
        tags: juntarTags(l.tags, this.tagsDeTodos()).slice(0, MAX_TAGS),
      })),
    );
    this.salvando.set(false);
    this.erro.set(erro ?? "");
    if (!erro) this.closed.emit();
  }
}
