import { CampoGrupoKpopComponent } from "@/components/gom/campo-grupo-kpop/campo-grupo-kpop.component";
import { CampoGrupoComponent } from "@/components/gom/campo-grupo/campo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { erroGrupoKpop } from "@/lib/grupos-kpop";
import { Component, computed, inject, input, output, signal } from "@angular/core";
import type { AcaoEmMassa } from "@/lib/banco-itens-types";
import { CATEGORIAS } from "@/lib/colar-lista";
import { MAX_DESCONTO } from "@/lib/desconto";
import type { ItemKey } from "@/lib/gom-types";
import { BancoItensService } from "@/services/banco-itens.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";

/** Item marcado e o que impede cada ação nele (o servidor confere de novo). */
export interface ItemMarcado {
  bancoId: string;
  /** Está em uma CEG (os avulsos com claim não contam). */
  naCeg: boolean;
  /** Com claim, na fila ou confirmado: não sai da CEG nem é excluído. */
  comClaim: boolean;
  valorTravado: boolean;
}

type Edicao = "VALOR" | "DESCONTO" | "CATEGORIA" | "GRUPO" | "GRUPO_KPOP" | "TAGS";

const TITULO: Record<Edicao, string> = {
  VALOR: "mudar o valor",
  DESCONTO: "dar desconto",
  CATEGORIA: "mudar a categoria",
  GRUPO: "mudar o “sai junto com”",
  GRUPO_KPOP: "mudar o grupo",
  TAGS: "incluir tags",
};

const qtd = (n: number) => `${n} ${n === 1 ? "item" : "itens"}`;

/** Barra fixa com as ações para os itens marcados; fica no fim da lista e reserva o próprio espaço. */
@Component({
  selector: "app-acoes-em-massa",
  imports: [
    CampoGrupoComponent,
    CampoGrupoKpopComponent,
    CampoTagsComponent,
    DialogComponent,
    IconeSolidoDirective,
    NumberValueDirective,
  ],
  templateUrl: "./acoes-em-massa.component.html",
  styleUrl: "./acoes-em-massa.component.scss",
})
export class AcoesEmMassaComponent {
  readonly itens = input.required<ItemMarcado[]>();
  /** CEG da lista; null no banco de itens. */
  readonly cegId = input<string | null>(null);
  readonly podeAtrelar = input(false);
  /** Ids dos itens marcados que podem ir para uma CEG, para escolher a CEG. */
  readonly atrelar = output<string[]>();
  readonly fechar = output<void>();

  private readonly banco = inject(BancoItensService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly TITULO = TITULO;
  protected readonly categorias = CATEGORIAS;
  protected readonly val = inputValue;
  protected readonly qtd = qtd;
  protected readonly BOTAO_CLS =
    "flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 text-xs font-medium transition hover:bg-muted disabled:opacity-40";

  protected readonly atrelaveis = computed(() =>
    this.itens().filter((i) => !i.naCeg && !i.comClaim),
  );
  protected readonly tiraveis = computed(() => this.itens().filter((i) => i.naCeg && !i.comClaim));
  protected readonly excluiveis = computed(() => this.itens().filter((i) => !i.comClaim));

  protected readonly edicao = signal<Edicao | null>(null);
  protected readonly valor = signal(0);
  protected readonly desconto = signal(0);
  protected readonly MAX_DESCONTO = MAX_DESCONTO;
  protected readonly categoria = signal<ItemKey | "" | null>(null);
  protected readonly tags = signal<string[]>([]);
  protected readonly grupo = signal<Grupo | null>(null);
  protected readonly grupoKpop = signal<string | null>(null);
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);
  protected readonly travados = computed(() => this.itens().filter((i) => i.valorTravado).length);

  protected editar(edicao: Edicao): void {
    this.valor.set(0);
    this.desconto.set(0);
    this.categoria.set(null);
    this.tags.set([]);
    this.grupo.set(null);
    this.grupoKpop.set(null);
    this.erro.set("");
    this.edicao.set(edicao);
  }

  protected atrelarLivres(): void {
    this.atrelar.emit(this.atrelaveis().map((i) => i.bancoId));
  }

  protected async tirar(): Promise<void> {
    const n = this.tiraveis().length;
    const ok = await this.confirm.confirmar({
      titulo: `tirar ${qtd(n)} da CEG?`,
      mensagem: `voltam a ficar disponíveis no banco, e os que têm "mostrar na vitrine" ficam à venda como avulsos.${this.sobra(n)}`,
      confirmar: "tirar da CEG",
      icone: "caution",
    });
    if (ok && (await this.executar({ acao: "TIRAR" }))) this.fechar.emit();
  }

  protected async excluir(): Promise<void> {
    const n = this.excluiveis().length;
    const daCeg = this.excluiveis().some((i) => i.naCeg);
    const ok = await this.confirm.confirmar({
      titulo: `excluir ${qtd(n)}?`,
      mensagem: `saem ${daCeg ? "da CEG e " : ""}do banco de itens. não dá para desfazer.${this.sobra(n)}`,
    });
    if (ok && (await this.executar({ acao: "EXCLUIR" }))) this.fechar.emit();
  }

  private sobra(n: number): string {
    const fora = this.itens().length - n;
    if (!fora) return "";
    return ` ${qtd(fora)} da seleção ${fora === 1 ? "não muda" : "não mudam"}, por ter claim ou não estar em uma CEG.`;
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const acao = this.acao();
    if (typeof acao === "string") {
      this.erro.set(acao);
      return;
    }
    if (await this.executar(acao)) this.edicao.set(null);
  }

  /** A ação do formulário aberto, ou o que falta preencher. */
  private acao(): AcaoEmMassa | string {
    switch (this.edicao()) {
      case "VALOR":
        return this.valor() > 0
          ? { acao: "VALOR", valor: this.valor() }
          : "informe um valor maior que zero.";
      case "DESCONTO": {
        const desconto = this.desconto() || 0;
        return Number.isInteger(desconto) && desconto >= 0 && desconto <= MAX_DESCONTO
          ? { acao: "DESCONTO", desconto }
          : `informe um número inteiro de 0 a ${MAX_DESCONTO}.`;
      }
      case "CATEGORIA": {
        const categoria = this.categoria();
        return categoria === null
          ? "escolha a categoria."
          : { acao: "CATEGORIA", categoria: categoria || null };
      }
      case "GRUPO":
        return { acao: "GRUPO", grupo: this.grupo() };
      case "GRUPO_KPOP":
        return (
          erroGrupoKpop(this.grupoKpop()) ?? { acao: "GRUPO_KPOP", grupoKpop: this.grupoKpop() }
        );
      default:
        return this.tags().length
          ? { acao: "TAGS", tags: this.tags() }
          : "escolha pelo menos uma tag.";
    }
  }

  private async executar(acao: AcaoEmMassa): Promise<boolean> {
    this.salvando.set(true);
    try {
      const r = await this.banco.emMassa(
        this.itens().map((i) => i.bancoId),
        acao,
        this.cegId() ?? undefined,
      );
      const fora = r.ignorados;
      const lista = fora
        .slice(0, 4)
        .map((i) => `${i.codigo} (${i.motivo})`)
        .join(", ");
      this.avisos.sucesso({
        titulo: `${qtd(r.feitos)} ${acao.acao === "EXCLUIR" ? (r.feitos === 1 ? "excluído" : "excluídos") : r.feitos === 1 ? "atualizado" : "atualizados"}`,
        mensagem: fora.length
          ? `sem mudança: ${lista}${fora.length > 4 ? ` e mais ${fora.length - 4}` : ""}.`
          : undefined,
        icone: "success",
      });
      return true;
    } catch (e) {
      const motivo = (e as Error).message;
      if (this.edicao()) this.erro.set(motivo);
      else this.avisos.mostrar(motivo);
      return false;
    } finally {
      this.salvando.set(false);
    }
  }
}
