import { CampoGrupoKpopComponent } from "@/components/gom/campo-grupo-kpop/campo-grupo-kpop.component";
import { CampoGrupoComponent } from "@/components/gom/campo-grupo/campo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { erroGrupoKpop } from "@/lib/grupos-kpop";
import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import {
  EscolherImagensComponent,
  type ImagemEscolhida,
} from "@/shared/escolher-imagens/escolher-imagens.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { inputValue } from "@/shared/dom";
import { CATEGORIAS, MAX_ITENS_POR_VEZ } from "@/lib/colar-lista";
import type { ItemKey } from "@/lib/gom-types";
import { STATUS_DA_ORIGEM, statusNaOrigem } from "@/lib/ceg-status";
import type { Origem, Pais } from "@/lib/origem";
import { AVISO_OPCOES } from "../ceg-detalhes/ceg-detalhes.component";
import { CEG_STATUS_META, INPUT_CLS, brl, type CegStatus } from "../cegs.model";
import {
  ColarListaModalComponent,
  type ItemColado,
} from "../colar-lista-modal/colar-lista-modal.component";
import { OrigemCamposComponent } from "../origem-campos/origem-campos.component";

interface LinhaItem {
  key: number;
  codigo: string;
  nome: string;
  valor: number;
  categoria: ItemKey | "";
  tags: string[];
  grupo: Grupo | null;
  grupoKpop: string | null;
  fotos: ImagemEscolhida[];
}

const linhaVazia = (key: number): LinhaItem => ({
  key,
  codigo: "",
  nome: "",
  valor: 0,
  categoria: "",
  tags: [],
  grupo: null,
  grupoKpop: null,
  fotos: [],
});

const preenchida = (i: LinhaItem) =>
  !!(
    i.codigo.trim() ||
    i.nome.trim() ||
    i.valor > 0 ||
    i.grupo ||
    i.grupoKpop !== null ||
    i.fotos.length
  );

/**
 * Nova CEG com os mesmos campos da visualização detalhada: dados (origem, prazo, status),
 * itens (código, nome, valor) e a rodada de claims (abertura, encerramento, aviso prévio).
 * Itens e rodada são opcionais: dá para criar a CEG só com os dados e completar depois.
 */
@Component({
  selector: "app-criar-ceg-modal",
  imports: [
    CampoGrupoComponent,
    CampoGrupoKpopComponent,
    CampoTagsComponent,
    DialogComponent,
    EscolherImagensComponent,
    IconeSolidoDirective,
    NumberValueDirective,
    OrigemCamposComponent,
    ColarListaModalComponent,
  ],
  templateUrl: "./criar-ceg-modal.component.html",
  styleUrl: "./criar-ceg-modal.component.scss",
})
export class CriarCegModalComponent {
  readonly open = input.required<boolean>();
  readonly closed = output<void>();
  /** Id da CEG criada (já com itens e agenda). */
  readonly saved = output<string>();

  private readonly cegs = inject(CegsService);
  private readonly banco = inject(BancoItensService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly avisoOpcoes = AVISO_OPCOES;
  protected readonly brl = brl;
  protected readonly val = inputValue;
  protected readonly hoje = new Date().toISOString().split("T")[0];

  // Dados
  protected readonly nome = signal("");
  protected readonly origem = signal<Origem>("INTER");
  protected readonly pais = signal<Pais | "">("");
  protected readonly prazo = signal("");
  protected readonly status = signal<CegStatus>("ABERTA");
  protected readonly tags = signal<string[]>([]);
  protected readonly statusList = computed(() => STATUS_DA_ORIGEM[this.origem()]);

  /** Vão depois que a CEG é criada. */
  protected readonly imagens = signal<ImagemEscolhida[]>([]);

  // Itens
  private proximaKey = 1;
  protected readonly itens = signal<LinhaItem[]>([linhaVazia(0)]);

  // Rodada de claims
  private readonly querAgendar = signal(false);
  /** Sem item não há o que agendar: tirar o último desliga a rodada. */
  protected readonly agendar = computed(
    () => this.querAgendar() && this.itensPreenchidos().length > 0,
  );
  protected readonly abreEm = signal("");
  protected readonly fechaEm = signal("");
  protected readonly avisoMinutos = signal(15);

  protected readonly categorias = CATEGORIAS;
  protected readonly colarOpen = signal(false);
  protected readonly codigos = computed(() =>
    this.itens()
      .map((i) => i.codigo.trim())
      .filter(Boolean),
  );
  protected readonly vagas = computed(() => MAX_ITENS_POR_VEZ - this.itensPreenchidos().length);

  /** Mesma cor, mesma regra: o último usado serve de sugestão. */
  protected readonly grupos = computed(() =>
    this.itens()
      .map((i) => i.grupo)
      .reverse(),
  );
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  /** Linhas preenchidas (as totalmente vazias são ignoradas). */
  protected readonly itensPreenchidos = computed(() => this.itens().filter(preenchida));

  protected readonly resumo = computed(() => {
    const itens = this.itensPreenchidos();
    return { qtd: itens.length, total: itens.reduce((s, i) => s + (i.valor || 0), 0) };
  });

  /** Cada origem tem os seus status: o escolhido passa para o equivalente. */
  protected trocarOrigem(origem: Origem): void {
    this.origem.set(origem);
    this.status.update((s) => statusNaOrigem(s, origem));
  }

  constructor() {
    effect(() => {
      if (!this.open()) return;
      this.nome.set("");
      this.origem.set("INTER");
      this.pais.set("");
      this.prazo.set("");
      this.status.set("ABERTA");
      this.tags.set([]);
      this.imagens.set([]);
      this.proximaKey = 1;
      this.itens.set([linhaVazia(0)]);
      this.querAgendar.set(false);
      this.colarOpen.set(false);
      this.abreEm.set("");
      this.fechaEm.set("");
      this.avisoMinutos.set(15);
      this.erro.set("");
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected adicionarLinha(): void {
    this.itens.update((prev) => [...prev, linhaVazia(this.proximaKey++)]);
  }

  protected atualizarLinha(key: number, patch: Partial<LinhaItem>): void {
    this.itens.update((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  }

  protected alternarAgenda(): void {
    this.querAgendar.set(!this.agendar());
  }

  /** A lista colada entra depois do que já foi preenchido; as linhas vazias dão lugar a ela. */
  protected readonly incluirColados = async (novos: ItemColado[]): Promise<string | null> => {
    this.itens.set([
      ...this.itensPreenchidos(),
      ...novos.map((i) => ({
        ...i,
        categoria: i.categoria ?? ("" as const),
        tags: i.tags ?? [],
        grupo: null,
        grupoKpop: null,
        fotos: [],
        key: this.proximaKey++,
      })),
    ]);
    this.erro.set("");
    return null;
  };

  protected async removerLinha(linha: LinhaItem): Promise<void> {
    if (preenchida(linha)) {
      const ok = await this.confirm.confirmar({
        titulo: `excluir o item ${linha.codigo.trim() ? `#${linha.codigo.trim()}` : "da lista"}?`,
      });
      if (!ok) return;
    }
    this.itens.update((prev) => {
      const resto = prev.filter((i) => i.key !== linha.key);
      return resto.length > 0 ? resto : [linhaVazia(this.proximaKey++)];
    });
  }

  /** Mesmas regras do cadastro de item (ClaimsService) + as da agenda. */
  private validar(): string | null {
    if (!this.nome().trim()) return "dê um nome para a CEG.";
    if (this.origem() === "INTER" && !this.pais()) return "escolha o país de origem.";
    if (!this.prazo()) return "escolha o prazo de encerramento.";

    if (this.vagas() < 0) return `são ${MAX_ITENS_POR_VEZ} itens no máximo por vez.`;
    const codigos = new Set<string>();
    for (const [n, i] of this.itensPreenchidos().entries()) {
      const linha = `item ${n + 1}`;
      const codigo = i.codigo.trim().toLowerCase();
      if (!codigo || !i.nome.trim()) return `${linha}: preencha código e nome.`;
      if (/\s/.test(codigo)) return `${linha}: o código não pode ter espaços.`;
      if (!(i.valor > 0)) return `${linha}: informe um valor maior que zero.`;
      const grupo = erroGrupoKpop(i.grupoKpop);
      if (grupo) return `${linha}: ${grupo}`;
      if (codigos.has(codigo)) return `o código ${i.codigo.trim()} está repetido.`;
      codigos.add(codigo);
    }

    if (this.agendar()) {
      const abre = this.abreEm() ? new Date(this.abreEm()) : null;
      if (!abre || Number.isNaN(abre.getTime())) return "escolha quando os claims abrem.";
      if (this.fechaEm() && new Date(this.fechaEm()) <= abre) {
        return "o encerramento dos claims precisa ser depois da abertura.";
      }
    }
    return null;
  }

  protected async salvar(): Promise<void> {
    if (this.salvando()) return;
    const invalido = this.validar();
    this.erro.set(invalido ?? "");
    if (invalido) return;

    const linhas = this.itensPreenchidos();
    this.salvando.set(true);
    try {
      const { id, itens } = await this.cegs.criar({
        nome: this.nome().trim(),
        origem: this.origem(),
        pais: (this.origem() === "INTER" && this.pais()) || undefined,
        prazo: this.prazo(),
        status: this.status(),
        tags: this.tags(),
        itens: linhas.map(({ codigo, nome, valor, categoria, tags, grupo, grupoKpop }) => ({
          codigo,
          nome,
          valor,
          categoria: categoria || undefined,
          tags,
          grupo,
          grupoKpop,
        })),
        agenda: this.agendar()
          ? {
              abreEm: new Date(this.abreEm()).toISOString(),
              avisoMinutos: this.avisoMinutos(),
              fechaEm: this.fechaEm() ? new Date(this.fechaEm()).toISOString() : undefined,
            }
          : undefined,
      });
      // A CEG já existe: repetir o cadastro criaria outra
      const faltou: string[] = [];
      if (this.imagens().length) {
        await this.cegs
          .incluirImagens(
            id,
            this.imagens().map((i) => i.arquivo),
          )
          .catch(() => faltou.push("imagens da CEG"));
      }
      for (const [n, { codigo, fotos }] of linhas.entries()) {
        if (!fotos.length) continue;
        await this.banco
          .incluirFotos(
            itens[n],
            fotos.map((f) => f.arquivo),
          )
          .catch(() => faltou.push(`fotos do #${codigo.trim()}`));
      }
      if (faltou.length) {
        this.avisos.mostrar(
          `a CEG foi criada, mas faltaram: ${faltou.join(", ")}. inclua de novo no card dela.`,
        );
      }
      this.saved.emit(id);
      this.closed.emit();
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.salvando.set(false);
    }
  }
}
