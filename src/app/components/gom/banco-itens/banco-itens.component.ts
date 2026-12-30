import { nomeDoGrupo } from "@/lib/grupos";
import { SeloGrupoComponent } from "@/shared/selo-grupo/selo-grupo.component";
import { PrecoComponent } from "@/shared/preco/preco.component";
import {
  AcoesEmMassaComponent,
  type ItemMarcado,
} from "@/components/gom/acoes-em-massa/acoes-em-massa.component";
import { SelecaoItensService } from "@/services/selecao-itens.service";
import { ListaTagsComponent } from "@/shared/lista-tags/lista-tags.component";
import { FiltroTagsComponent } from "@/shared/filtro-tags/filtro-tags.component";
import { achou, tagsEmUso, temTags } from "@/lib/tags";
import { CEG_STATUS_META } from "@/lib/ceg-status";
import { Component, DestroyRef, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ITEM_STATUS_META, type CegItem } from "@/lib/claims-types";
import type { ItemBanco } from "@/lib/banco-itens-types";
import { ITEM_META } from "@/lib/gom-types";
import { BancoItensService } from "@/services/banco-itens.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS, brl, type CegGOM } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { ItemBancoModalComponent } from "./item-banco-modal/item-banco-modal.component";
import { NovosItensModalComponent } from "./novos-itens-modal/novos-itens-modal.component";
import { AtrelarItensModalComponent } from "./atrelar-itens-modal/atrelar-itens-modal.component";
import { ClaimsJoinerModalComponent } from "@/components/gom/gerenciamento-cegs/ceg-detalhes/claims-joiner-modal/claims-joiner-modal.component";
import { ItemModalComponent } from "@/components/gom/gerenciamento-cegs/ceg-detalhes/item-modal/item-modal.component";

type Filtro = "TODOS" | "LIVRES" | "EM_CEG";

interface Linha {
  item: ItemBanco;
  /** CegItem criado a partir dele (undefined = livre no banco). */
  cegItem?: CegItem;
  ceg?: CegGOM;
}

/**
 * Banco de itens da comunidade: a GOM cadastra os itens um a um e depois atrela cada um (ou
 * vários de uma vez) a uma CEG aberta.
 */
@Component({
  selector: "app-banco-itens",
  imports: [
    SeloGrupoComponent,
    PrecoComponent,
    AcoesEmMassaComponent,
    FiltroTagsComponent,
    ListaTagsComponent,
    FotoItemComponent,
    IconeSolidoDirective,
    EstadoListaComponent,
    RouterLink,
    AssinaturaComponent,
    ItemBancoModalComponent,
    NovosItensModalComponent,
    AtrelarItensModalComponent,
    ClaimsJoinerModalComponent,
    ItemModalComponent,
  ],
  templateUrl: "./banco-itens.component.html",
  styleUrl: "./banco-itens.component.scss",
})
export class BancoItensComponent {
  private readonly banco = inject(BancoItensService);
  protected readonly claims = inject(ClaimsService);
  private readonly cegs = inject(CegsService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly recursos = [this.banco.recurso, this.claims.recurso];
  protected readonly ITEM_META = ITEM_META;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly ITEM_STATUS = ITEM_STATUS_META;
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  protected readonly filtros: { label: string; value: Filtro }[] = [
    { label: "todos", value: "TODOS" },
    { label: "livres", value: "LIVRES" },
    { label: "em CEG", value: "EM_CEG" },
  ];
  protected readonly filtro = signal<Filtro>("TODOS");
  protected readonly busca = signal("");
  protected readonly tagsEscolhidas = signal<string[]>([]);

  /** Modal de cadastro/edição (id null = novo). */
  protected readonly itemModal = signal<{ id: string } | null>(null);
  protected readonly novosOpen = signal(false);
  /** Modal de atrelar (com os itens já marcados). */
  protected readonly atrelarModal = signal<{ bancoIds: string[] } | null>(null);

  /** Claims de um item avulso: pessoa, pagamento, avaria e abandono. */
  protected readonly claimsModal = signal<{ cegId: string; joinerId: string | null } | null>(null);
  protected readonly cegItemModal = signal<{ cegId: string; id: string } | null>(null);

  private readonly todas = computed<Linha[]>(() =>
    this.banco.itens().map((item) => {
      const cegItem = this.claims.itemDoBanco(item.id);
      return { item, cegItem, ceg: cegItem ? this.cegs.porId(cegItem.cegId) : undefined };
    }),
  );

  protected readonly contagem = computed(() => {
    const todas = this.todas();
    const livres = todas.filter((l) => !l.cegItem);
    return {
      total: todas.length,
      livres: livres.length,
      emCeg: todas.filter((l) => l.cegItem && !l.ceg?.avulsos).length,
      avulsos: todas.filter((l) => l.ceg?.avulsos).length,
      valorLivre: livres.reduce((s, l) => s + l.item.valor, 0),
    };
  });

  protected readonly linhas = computed(() => {
    const filtro = this.filtro();
    const escolhidas = this.tagsEscolhidas();
    return this.todas()
      .filter((l) =>
        filtro === "LIVRES"
          ? !l.cegItem
          : filtro === "EM_CEG"
            ? !!l.cegItem && !l.ceg?.avulsos
            : true,
      )
      .filter(
        (l) =>
          temTags(this.tagsDa(l), escolhidas) &&
          achou(this.busca(), [
            l.item.codigo,
            l.item.nome,
            l.item.notas,
            l.item.grupo && nomeDoGrupo(l.item.grupo),
            ...(l.ceg?.avulsos ? [] : [l.ceg?.codigo, l.ceg?.nome]),
            ...this.tagsDa(l),
          ]),
      );
  });

  protected readonly tags = computed(() => tagsEmUso(this.linhas().map((l) => this.tagsDa(l))));

  /** As do item e as da CEG em que ele está. */
  private tagsDa(l: Linha): string[] {
    return [...l.item.tags, ...(l.ceg?.tags ?? [])];
  }

  protected readonly podeAtrelar = computed(() => this.claims.cegsParaAtrelar().length > 0);

  protected filtroClass(value: Filtro): string {
    return `shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.filtro() === value
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }

  // Seleção para as ações em massa
  protected readonly selecao = inject(SelecaoItensService);
  protected readonly selecionando = computed(() => this.selecao.onde() === "banco");
  protected readonly todosMarcados = computed(
    () => this.linhas().length > 0 && this.linhas().every((l) => this.marcado(l.item.id)),
  );
  /** Só o que está na tela: mudar o filtro não deixa item marcado escondido. */
  protected readonly marcados = computed<ItemMarcado[]>(() =>
    this.linhas()
      .filter((l) => this.marcado(l.item.id))
      .map((l) => ({
        bancoId: l.item.id,
        naCeg: !!l.cegItem && !l.ceg?.avulsos,
        comClaim: !!l.cegItem && l.cegItem.status !== "DISPONIVEL",
        valorTravado: !!l.ceg?.avulsos,
      })),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.selecao.fechar("banco"));
  }

  protected marcado(id: string): boolean {
    return this.selecao.ids().has(id);
  }

  protected alternarSelecao(): void {
    if (this.selecionando()) this.selecao.fechar("banco");
    else this.selecao.abrir("banco");
  }

  protected marcarTodos(): void {
    this.selecao.alternarTodos(this.linhas().map((l) => l.item.id));
  }

  protected abrirClaims(ci: CegItem): void {
    const claim = this.claims.donoDo(ci) ?? this.claims.filaDoItem(ci.id)[0];
    this.claimsModal.set({ cegId: ci.cegId, joinerId: claim?.joinerId ?? null });
  }

  /** Só sai da CEG o item ainda disponível (sem claims). */
  protected podeDesatrelar(l: Linha): boolean {
    return l.cegItem?.status === "DISPONIVEL";
  }

  protected async desatrelar(l: Linha): Promise<void> {
    if (!l.cegItem || !this.podeDesatrelar(l)) return;
    const ok = await this.confirm.confirmar({
      titulo: `tirar ${l.item.codigo} da ${l.ceg?.codigo ?? "CEG"}?`,
      mensagem: `o #${l.cegItem.codigo} sai do inventário de ${l.ceg?.nome ?? "CEG"} e o item volta livre para o banco${l.item.naVitrine ? " e para a vitrine, como item avulso" : ""}.`,
      confirmar: "tirar da CEG",
      icone: "caution",
    });
    if (ok) await this.avisos.tentar(this.claims.removerItem(l.cegItem.id));
  }

  protected async atrelarAMim(l: Linha): Promise<void> {
    await this.avisos.tentar(this.claims.atrelarDoBancoAMim(l.item.id), {
      titulo: "o item é seu",
      icone: "like",
    });
  }

  protected async devolver(l: Linha): Promise<void> {
    if (!l.cegItem) return;
    const ok = await this.confirm.confirmar({
      titulo: `devolver ${l.item.codigo}?`,
      mensagem: `${l.item.nome} deixa de ser seu e volta a ficar livre.`,
      confirmar: "devolver",
      icone: "caution",
    });
    if (ok) await this.avisos.tentar(this.claims.devolverMeuItem(l.cegItem.id));
  }

  protected async excluir(l: Linha): Promise<void> {
    if (l.cegItem) return;
    const ok = await this.confirm.confirmar({
      titulo: `excluir ${l.item.codigo}?`,
      mensagem: `${l.item.nome} sai do banco de itens.`,
    });
    if (ok) await this.avisos.tentar(this.banco.remover(l.item.id));
  }
}
