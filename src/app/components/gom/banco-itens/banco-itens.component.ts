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
import { tagsComGrupo } from "@/lib/grupos-kpop";
import { achou, tagsEmUso, temTags } from "@/lib/tags";
import { CEG_STATUS_META } from "@/lib/ceg-status";
import { Component, DestroyRef, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ITEM_STATUS_META, type CegItem, type Claim } from "@/lib/claims-types";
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
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";
import { INPUT_CLS, brl, type CegGOM } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { ItemBancoModalComponent } from "./item-banco-modal/item-banco-modal.component";
import { NovosItensModalComponent } from "./novos-itens-modal/novos-itens-modal.component";
import { AtrelarItensModalComponent } from "./atrelar-itens-modal/atrelar-itens-modal.component";
import { ClaimsJoinerModalComponent } from "@/components/gom/gerenciamento-cegs/ceg-detalhes/claims-joiner-modal/claims-joiner-modal.component";
import { ItemModalComponent } from "@/components/gom/gerenciamento-cegs/ceg-detalhes/item-modal/item-modal.component";

type Filtro = "DISPONIVEIS" | "EM_CEG" | "COM_DONO" | "TODOS";

interface Linha {
  item: ItemBanco;
  /** CegItem criado a partir dele, em uma CEG ou avulso com claim. */
  cegItem?: CegItem;
  ceg?: CegGOM;
  /** Está em uma CEG de verdade (os avulsos ficam em uma interna, que não aparece). */
  naCeg: boolean;
  /** Claim confirmado: de quem é o item. */
  dono?: Claim;
  /** Claims esperando a equipe, em um avulso ainda sem dono. */
  naFila: number;
}

/**
 * Banco de itens da comunidade: a GOM cadastra os itens um a um e depois atrela cada um (ou
 * vários de uma vez) a uma CEG aberta.
 */
@Component({
  selector: "app-banco-itens",
  imports: [
    LinkPerfilComponent,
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
    { label: "disponíveis", value: "DISPONIVEIS" },
    { label: "em CEG", value: "EM_CEG" },
    { label: "com dono", value: "COM_DONO" },
    { label: "todos", value: "TODOS" },
  ];
  protected readonly filtro = signal<Filtro>("DISPONIVEIS");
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
      const ceg = cegItem ? this.cegs.porId(cegItem.cegId) : undefined;
      const dono = cegItem?.status === "CONFIRMADO" ? this.claims.donoDo(cegItem) : undefined;
      const naCeg = !!cegItem && !ceg?.avulsos;
      const naFila = cegItem && !naCeg && !dono ? this.claims.filaDoItem(cegItem.id).length : 0;
      return { item, cegItem, ceg, naCeg, dono, naFila };
    }),
  );

  private noFiltro(l: Linha, filtro: Filtro): boolean {
    switch (filtro) {
      case "DISPONIVEIS":
        return !l.naCeg && l.cegItem?.status !== "CONFIRMADO";
      case "EM_CEG":
        return l.naCeg;
      case "COM_DONO":
        return l.cegItem?.status === "CONFIRMADO";
      case "TODOS":
        return true;
    }
  }

  protected readonly contagem = computed(() => {
    const todas = this.todas();
    const disponiveis = todas.filter((l) => this.noFiltro(l, "DISPONIVEIS"));
    return {
      total: todas.length,
      disponiveis: disponiveis.length,
      valorDisponivel: disponiveis.reduce((s, l) => s + l.item.valor, 0),
      // Com claim na fila, o avulso não vai para uma CEG
      atrelaveis: todas.filter((l) => !l.cegItem).length,
      emCeg: todas.filter((l) => this.noFiltro(l, "EM_CEG")).length,
      comDono: todas.filter((l) => this.noFiltro(l, "COM_DONO")).length,
    };
  });

  protected readonly linhas = computed(() => {
    const filtro = this.filtro();
    const escolhidas = this.tagsEscolhidas();
    return this.todas()
      .filter((l) => this.noFiltro(l, filtro))
      .filter(
        (l) =>
          temTags(this.tagsDa(l), escolhidas) &&
          achou(this.busca(), [
            l.item.codigo,
            l.item.nome,
            l.item.notas,
            l.item.grupo && nomeDoGrupo(l.item.grupo),
            l.dono?.joinerNome,
            l.dono?.joinerUsername,
            ...(l.ceg?.avulsos ? [] : [l.ceg?.codigo, l.ceg?.nome]),
            ...this.tagsDa(l),
          ]),
      );
  });

  protected readonly tags = computed(() => tagsEmUso(this.linhas().map((l) => this.tagsDa(l))));

  /** O filtro não tem nada, mesmo sem busca nem tags, e há itens em outro. */
  protected readonly vazioNoFiltro = computed(
    () =>
      !this.busca().trim() &&
      this.tagsEscolhidas().length === 0 &&
      this.linhas().length === 0 &&
      this.contagem().total > 0,
  );
  protected readonly semDisponiveis = computed(() => {
    const { emCeg, comDono } = this.contagem();
    return [
      ...(emCeg > 0 ? [`${emCeg} em CEG`] : []),
      ...(comDono > 0 ? [`${comDono} com dono`] : []),
    ].join(" e ");
  });

  /** As do item e as da CEG em que ele está. */
  private tagsDa(l: Linha): string[] {
    return [...tagsComGrupo(l.item), ...(l.ceg?.tags ?? [])];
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
        naCeg: l.naCeg,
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

  /** O status próprio do item, quando diz algo além dos outros selos. */
  protected mostrarEtapa(l: Linha): boolean {
    if (l.cegItem) return !l.naCeg && l.item.etapa !== l.cegItem.status;
    return l.item.etapa !== "DISPONIVEL";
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
      mensagem: `o #${l.cegItem.codigo} sai do inventário de ${l.ceg?.nome ?? "CEG"} e o item volta a ficar disponível no banco${l.item.naVitrine ? " e para a vitrine, como item avulso" : ""}.`,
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
      mensagem: `${l.item.nome} deixa de ser seu e volta a ficar disponível.`,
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
