import { CampoGrupoKpopComponent } from "@/components/gom/campo-grupo-kpop/campo-grupo-kpop.component";
import { CampoGrupoComponent } from "@/components/gom/campo-grupo/campo-grupo.component";
import type { Grupo } from "@/lib/grupos";
import { erroGrupoKpop } from "@/lib/grupos-kpop";
import { FotosDoItemComponent } from "@/components/gom/fotos-do-item/fotos-do-item.component";
import { MAX_DESCONTO, comDesconto, descontoDe } from "@/lib/desconto";
import { AvisosService } from "@/shared/avisos/avisos.service";
import type { ImagemEscolhida } from "@/shared/escolher-imagens/escolher-imagens.component";
import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { CLAIM_STATUS_META, ITEM_STATUS_META, type CegItem } from "@/lib/claims-types";
import { CATEGORIAS } from "@/lib/colar-lista";
import type { ItemKey } from "@/lib/gom-types";
import { erroDe } from "@/services/api.service";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS, brl } from "../../cegs.model";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/**
 * Cadastro/edição de um item da CEG: código, nome, valor, avaria e abandono. Na edição mostra
 * também quem é a dona e o histórico de claims do item.
 */
@Component({
  selector: "app-item-modal",
  imports: [
    CampoGrupoComponent,
    CampoGrupoKpopComponent,
    FotosDoItemComponent,
    CampoTagsComponent,
    LinkPerfilComponent,
    DialogComponent,
    IconeSolidoDirective,
    NumberValueDirective,
    AssinaturaComponent,
  ],
  templateUrl: "./item-modal.component.html",
  styleUrl: "./item-modal.component.scss",
})
export class ItemModalComponent {
  readonly open = input.required<boolean>();
  readonly cegId = input.required<string>();
  /** null = novo item. */
  readonly itemId = input<string | null>(null);
  readonly closed = output<void>();

  protected readonly claims = inject(ClaimsService);
  private readonly cegs = inject(CegsService);
  private readonly banco = inject(BancoItensService);
  protected readonly categorias = CATEGORIAS;
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly ITEM_META = ITEM_STATUS_META;
  protected readonly CLAIM_META = CLAIM_STATUS_META;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  protected readonly codigo = signal("");
  protected readonly nome = signal("");
  /** Sem o desconto. */
  protected readonly valor = signal(0);
  protected readonly desconto = signal(0);
  protected readonly MAX_DESCONTO = MAX_DESCONTO;
  protected readonly valorFinal = computed(
    () => comDesconto(Math.round(this.valor() * 100), this.desconto()) / 100,
  );
  /** Enviadas ao salvar. */
  protected readonly fotosNovas = signal<ImagemEscolhida[]>([]);
  /** Categoria do item no banco: é a mesma, não fica gravada na CEG. */
  private readonly categoriaSalva = computed<ItemKey | "">(() => {
    const id = this.item()?.bancoId;
    return (id && this.banco.porId(id)?.categoria) || "";
  });
  /** null = a pessoa não mexeu (vale a do banco, que pode chegar depois do modal abrir). */
  private readonly categoriaEscolhida = signal<ItemKey | "" | null>(null);
  protected readonly categoria = computed(() => this.categoriaEscolhida() ?? this.categoriaSalva());
  /** Como a categoria: são as do item no banco; null = a pessoa não mexeu. */
  private readonly tagsEscolhidas = signal<string[] | null>(null);
  protected readonly tags = computed(() => this.tagsEscolhidas() ?? this.item()?.tags ?? []);
  /** undefined = a pessoa não mexeu. */
  protected readonly grupoEscolhido = signal<Grupo | null | undefined>(undefined);
  protected readonly grupo = computed(() => {
    const escolhido = this.grupoEscolhido();
    return escolhido === undefined ? (this.item()?.grupo ?? null) : escolhido;
  });
  /** undefined = a pessoa não mexeu. */
  protected readonly grupoKpopEscolhido = signal<string | null | undefined>(undefined);
  protected readonly grupoKpop = computed(() => {
    const escolhido = this.grupoKpopEscolhido();
    return escolhido === undefined ? (this.item()?.grupoKpop ?? null) : escolhido;
  });
  protected readonly gruposDaCeg = computed(() =>
    this.claims.itensDa(this.cegId()).map((i) => i.grupo ?? null),
  );
  protected readonly avaria = signal(false);
  protected readonly avariaNota = signal("");
  protected readonly abandonado = signal(false);
  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  /** Item atual (sempre lido do service, para refletir mudanças de status). */
  protected readonly item = computed<CegItem | undefined>(() => {
    const id = this.itemId();
    return id ? this.claims.itensDa(this.cegId()).find((i) => i.id === id) : undefined;
  });
  /** Item avulso: código e valor são os do banco de itens. */
  protected readonly avulso = computed(() => !!this.cegs.porId(this.cegId())?.avulsos);
  protected readonly dono = computed(() => {
    const item = this.item();
    return item ? this.claims.donoDo(item) : undefined;
  });
  protected readonly historico = computed(() => {
    const id = this.itemId();
    return id ? this.claims.claimsDoItem(id) : [];
  });

  constructor() {
    // Preenche o formulário ao abrir (não a cada mudança do item, para não perder a edição)
    effect(() => {
      if (!this.open()) return;
      const id = this.itemId();
      const cegId = this.cegId();
      const item = untracked(() =>
        id ? this.claims.itensDa(cegId).find((i) => i.id === id) : undefined,
      );
      this.codigo.set(item?.codigo ?? "");
      this.nome.set(item?.nome ?? "");
      this.valor.set(item?.valorCheio ?? item?.valor ?? 0);
      this.desconto.set(item ? descontoDe(item.valor, item.valorCheio) : 0);
      this.fotosNovas.set([]);
      this.categoriaEscolhida.set(null);
      this.tagsEscolhidas.set(null);
      this.grupoEscolhido.set(undefined);
      this.grupoKpopEscolhido.set(undefined);
      this.avaria.set(!!item?.avaria);
      this.avariaNota.set(item?.avariaNota ?? "");
      this.abandonado.set(!!item?.abandonado);
      this.erro.set("");
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected mudarTags(tags: string[]): void {
    this.tagsEscolhidas.set(tags);
  }

  protected mudarCategoria(valor: string): void {
    this.categoriaEscolhida.set(valor as ItemKey | "");
  }

  protected async salvar(): Promise<void> {
    if (await this.gravar()) this.closed.emit();
  }

  /** false = não salvou (o erro aparece no formulário). */
  private async gravar(): Promise<boolean> {
    if (this.salvando()) return false;
    const invalido = erroGrupoKpop(this.grupoKpopEscolhido());
    this.erro.set(invalido ?? "");
    if (invalido) return false;
    const dados = {
      codigo: this.codigo(),
      nome: this.nome(),
      valor: this.valor() || 0,
      desconto: this.desconto() || 0,
      // Só vai quando a pessoa escolheu: assim não apaga a que está no banco
      categoria: this.categoriaParaEnviar(),
      tags: this.tagsEscolhidas() ?? undefined,
      grupo: this.grupoEscolhido(),
      grupoKpop: this.grupoKpopEscolhido(),
      avaria: this.avaria(),
      avariaNota: this.avariaNota(),
      abandonado: this.abandonado(),
    };
    const id = this.itemId();
    this.salvando.set(true);
    let bancoId = this.item()?.bancoId;
    const gravar = async () => {
      if (id) await this.claims.atualizarItem(id, dados);
      else ({ bancoId } = await this.claims.adicionarItem(this.cegId(), dados));
    };
    const erro = await erroDe(gravar());
    const fotos = this.fotosNovas().map((f) => f.arquivo);
    if (!erro && bancoId && fotos.length) {
      // O item já está salvo: tentar de novo pelo formulário repetiria o cadastro
      await this.banco
        .incluirFotos(bancoId, fotos)
        .catch((e: Error) => this.avisos.mostrar(`faltaram fotos do item: ${e.message}`));
      this.fotosNovas.set([]);
    }
    this.salvando.set(false);
    this.erro.set(erro ?? "");
    return !erro;
  }

  /** Item novo sem categoria não manda nada; na edição, null tira a que existe. */
  private categoriaParaEnviar(): ItemKey | null | undefined {
    const escolhida = this.categoriaEscolhida();
    if (escolhida === null) return undefined;
    return escolhida || (this.itemId() ? null : undefined);
  }

  protected async remover(): Promise<void> {
    const item = this.item();
    if (!item) return;
    const ok = await this.confirm.confirmar({
      titulo: `tirar o #${item.codigo} da CEG?`,
      mensagem: `${item.nome} sai do inventário da CEG e volta a ficar disponível no banco de itens.`,
      confirmar: "tirar da CEG",
    });
    if (!ok) return;
    const erro = await erroDe(this.claims.removerItem(item.id));
    this.erro.set(erro ?? "");
    if (!erro) this.closed.emit();
  }

  /** Salva as alterações e devolve o item abandonado ao estoque. */
  protected async liberar(): Promise<void> {
    const id = this.itemId();
    if (!id || !(await this.gravar())) return;
    const erro = await erroDe(this.claims.liberarItem(id));
    this.erro.set(erro ?? "");
    if (!erro) this.closed.emit();
  }

  protected fmtDataHora(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }

  protected toggleClass(ativo: boolean, cor: "amber" | "rose"): string {
    const on =
      cor === "amber"
        ? "border-amber-300 bg-amber-50 text-amber-800"
        : "border-rose-300 bg-rose-50 text-rose-800";
    return `flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
      ativo ? on : "border-border bg-card hover:bg-muted/50"
    }`;
  }
}
