import { CobrarCegModalComponent } from "./cobrar-ceg-modal/cobrar-ceg-modal.component";
import { ExcluirCegModalComponent } from "./excluir-ceg-modal/excluir-ceg-modal.component";
import { ListaTagsComponent } from "@/shared/lista-tags/lista-tags.component";
import { FiltroTagsComponent } from "@/shared/filtro-tags/filtro-tags.component";
import { tagsComGrupo } from "@/lib/grupos-kpop";
import { achou, tagsEmUso, temTags } from "@/lib/tags";
import { STATUS_DA_ORIGEM, progresso, voltaDeStatus } from "@/lib/ceg-status";
import {
  Component,
  ElementRef,
  afterRenderEffect,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { ActivatedRoute } from "@angular/router";
import { rotuloOrigem } from "@/lib/origem";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { CegPostsService } from "@/services/ceg-posts.service";
import { CegsService } from "@/services/cegs.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { ClaimsService } from "@/services/claims.service";
import { RepassesService } from "@/services/repasses.service";
import { inputValue } from "@/shared/dom";
import {
  CEG_STATUS_META,
  FILTROS,
  INPUT_CLS,
  confirmarVolta,
  fmtDate,
  type CegGOM,
  type CegStatus,
  type PagamentoJoiner,
} from "./cegs.model";
import { CegDetalhesComponent } from "./ceg-detalhes/ceg-detalhes.component";
import { EditarCegModalComponent } from "./editar-ceg-modal/editar-ceg-modal.component";
import { CriarCegModalComponent } from "./criar-ceg-modal/criar-ceg-modal.component";
import { NovidadesModalComponent } from "./novidades-modal/novidades-modal.component";
import {
  FilaRepassesComponent,
  type FiltroRepasseCeg,
} from "./fila-repasses/fila-repasses.component";
import { PagamentosModalComponent } from "./pagamentos-modal/pagamentos-modal.component";

@Component({
  selector: "app-gerenciamento-cegs",
  imports: [
    CobrarCegModalComponent,
    FiltroTagsComponent,
    ListaTagsComponent,
    EstadoListaComponent,
    IconeSolidoDirective,
    CriarCegModalComponent,
    PagamentosModalComponent,
    FilaRepassesComponent,
    NovidadesModalComponent,
    CegDetalhesComponent,
    EditarCegModalComponent,
    ExcluirCegModalComponent,
  ],
  templateUrl: "./gerenciamento-cegs.component.html",
  styleUrl: "./gerenciamento-cegs.component.scss",
})
export class GerenciamentoCegsComponent {
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly repasseService = inject(RepassesService);

  protected readonly posts = inject(CegPostsService);
  protected readonly claims = inject(ClaimsService);
  protected readonly filtros = FILTROS;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly STATUS_DA_ORIGEM = STATUS_DA_ORIGEM;
  protected readonly progresso = progresso;
  protected readonly fmtDate = fmtDate;
  /** Botão de ação do card (altura de toque confortável no celular). */
  protected readonly ACAO_CLS =
    "flex h-9 shrink-0 items-center gap-1.5 rounded-pill border border-border bg-muted/50 px-3 text-xs font-medium transition hover:bg-muted active:scale-[0.98]";

  protected readonly rotuloOrigem = rotuloOrigem;
  protected readonly cegsService = inject(CegsService);
  protected readonly cegs = this.cegsService.cegs;
  protected readonly pagamentos = this.cegsService.pagamentos;
  protected readonly filtro = signal<CegStatus | "TODAS">("TODAS");
  protected readonly busca = signal("");
  protected readonly tagsEscolhidas = signal<string[]>([]);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly val = inputValue;
  protected readonly criarOpen = signal(false);
  protected readonly pagamentosCeg = signal<CegGOM | null>(null);
  /** Joiner aberta no painel de claims a partir dos pagamentos. */
  protected readonly joinerAberta = signal<{ cegId: string; joinerId: string } | null>(null);
  protected readonly novidadesCeg = signal<CegGOM | null>(null);
  protected readonly editarCeg = signal<CegGOM | null>(null);
  protected readonly cobrarCeg = signal<CegGOM | null>(null);
  protected readonly excluirCeg = signal<CegGOM | null>(null);
  protected readonly filaCeg = signal<FiltroRepasseCeg>("TODAS");
  /** CEGs com o painel de detalhes (itens + claims) aberto. */
  protected readonly expandidas = signal<ReadonlySet<string>>(new Set());
  private readonly filaSection = viewChild.required("filaSection", { read: ElementRef });

  /** "#repasses", do dashboard: a fila fica abaixo das CEGs, então espera as listas carregarem. */
  private readonly fragmento = toSignal(inject(ActivatedRoute).fragment);
  private rolou = false;

  constructor() {
    afterRenderEffect(() => {
      if (this.fragmento() !== "repasses" || this.rolou) return;
      const listas = [this.cegsService.recurso, this.claims.recurso, this.repasseService.recurso];
      if (listas.some((r) => r.estado() === "carregando")) return;
      this.rolou = true;
      (this.filaSection().nativeElement as HTMLElement).scrollIntoView({ block: "start" });
    });
  }

  protected readonly filtradas = computed(() => {
    const filtro = this.filtro();
    const escolhidas = this.tagsEscolhidas();
    return this.cegs().filter(
      (c) =>
        (filtro === "TODAS" || c.status === filtro) &&
        temTags(this.tagsDa(c), escolhidas) &&
        achou(this.busca(), [
          c.codigo,
          c.nome,
          ...this.tagsDa(c),
          ...this.claims.itensDa(c.id).map((i) => i.nome),
        ]),
    );
  });
  protected readonly tags = computed(() => tagsEmUso(this.filtradas().map((c) => this.tagsDa(c))));

  /** As da CEG e as dos itens dela. */
  private tagsDa(c: CegGOM): string[] {
    return [...c.tags, ...this.claims.itensDa(c.id).flatMap(tagsComGrupo)];
  }

  protected readonly pagamentosDoModal = computed(() => {
    const ceg = this.pagamentosCeg();
    return ceg ? (this.pagamentos()[ceg.id] ?? []) : [];
  });

  protected filtroClass(value: CegStatus | "TODAS"): string {
    return `shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.filtro() === value
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }

  /** Pagamentos da CEG (nem toda CEG tem). */
  protected pagamentosDa(cegId: string): PagamentoJoiner[] {
    return this.pagamentos()[cegId] ?? [];
  }

  protected pagamentosPend(cegId: string): number {
    return (this.pagamentos()[cegId] ?? []).filter((r) => r.status !== "PAGO").length;
  }

  /** Comprovantes esperando conferência: itens da CEG e cobranças de frete e taxas. */
  protected porConferir(ceg: CegGOM): number {
    const cobrancas = ceg.cobrancas.flatMap((c) => c.joiners);
    return (
      this.claims.comprovantesPorConferir(ceg.id) +
      cobrancas.filter((j) => j.comprovantes.length > 0 && !j.pago).length
    );
  }

  /** Abre os claims da joiner, onde cada item é marcado como pago. */
  protected verItens(cegId: string, joinerId: string): void {
    this.pagamentosCeg.set(null);
    this.expandidas.update((prev) => new Set(prev).add(cegId));
    this.joinerAberta.set({ cegId, joinerId });
  }

  /** Abre a fila de repasses filtrada pela CEG. */
  protected verRepasses(cegId: string): void {
    this.filaCeg.set(cegId);
    (this.filaSection().nativeElement as HTMLElement).scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }

  protected alternarDetalhes(cegId: string): void {
    this.expandidas.update((prev) => {
      const next = new Set(prev);
      if (!next.delete(cegId)) next.add(cegId);
      return next;
    });
  }

  protected async onStatusChange(ceg: CegGOM, e: Event): Promise<void> {
    const status = inputValue(e) as CegStatus;
    // Controlado: o select só muda junto com o dado salvo
    (e.target as HTMLSelectElement).value = ceg.status;
    if (
      voltaDeStatus(ceg.status, status, ceg.origem) &&
      !(await this.confirm.confirmar(confirmarVolta(ceg.nome, status)))
    ) {
      return;
    }
    await this.avisos.tentar(this.cegsService.editar(ceg.id, { status }));
  }

  /** O modal já criou a CEG (com itens e agenda): abre o card dela já expandido. */
  protected handleCriar(id: string): void {
    this.filtro.set("TODAS");
    this.busca.set("");
    this.tagsEscolhidas.set([]);
    this.expandidas.update((prev) => new Set(prev).add(id));
  }
}
