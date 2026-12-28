import { Component, ElementRef, computed, inject, signal, viewChild } from "@angular/core";
import {
  BarChart3,
  ChevronDown,
  Clock,
  Layers,
  Megaphone,
  Package,
  Pencil,
  Plus,
  Repeat2,
  Users,
} from "lucide-angular";
import { IconDirective } from "@/shared/icon.directive";
import { CegPostsService } from "@/services/ceg-posts.service";
import { CegsService } from "@/services/cegs.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { ClaimsService } from "@/services/claims.service";
import { RepassesService } from "@/services/repasses.service";
import { inputValue } from "@/shared/dom";
import {
  CEG_STATUS_META,
  FILTROS,
  fmtDate,
  type CegGOM,
  type CegStatus,
  type Repasse,
} from "./cegs.model";
import { CegDetalhesComponent } from "./ceg-detalhes/ceg-detalhes.component";
import { EditarCegModalComponent } from "./editar-ceg-modal/editar-ceg-modal.component";
import { CriarCegModalComponent } from "./criar-ceg-modal/criar-ceg-modal.component";
import { NovidadesModalComponent } from "./novidades-modal/novidades-modal.component";
import {
  FilaRepassesComponent,
  type FiltroRepasseCeg,
} from "./fila-repasses/fila-repasses.component";
import { RepassesModalComponent } from "./repasses-modal/repasses-modal.component";

@Component({
  selector: "app-gerenciamento-cegs",
  imports: [
    EstadoListaComponent,
    IconDirective,
    CriarCegModalComponent,
    RepassesModalComponent,
    FilaRepassesComponent,
    NovidadesModalComponent,
    CegDetalhesComponent,
    EditarCegModalComponent,
  ],
  templateUrl: "./gerenciamento-cegs.component.html",
  styleUrl: "./gerenciamento-cegs.component.scss",
})
export class GerenciamentoCegsComponent {
  private readonly avisos = inject(AvisosService);
  protected readonly repasseService = inject(RepassesService);

  protected readonly posts = inject(CegPostsService);
  protected readonly claims = inject(ClaimsService);

  protected readonly icons = {
    BarChart3,
    ChevronDown,
    Clock,
    Layers,
    Megaphone,
    Package,
    Pencil,
    Plus,
    Repeat2,
    Users,
  };
  protected readonly filtros = FILTROS;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly steps = Object.keys(CEG_STATUS_META) as CegStatus[];
  protected readonly fmtDate = fmtDate;
  /** Botão de ação do card (altura de toque confortável no celular). */
  protected readonly ACAO_CLS =
    "flex h-9 shrink-0 items-center gap-1.5 rounded-pill border border-border bg-muted/50 px-3 text-xs font-medium transition hover:bg-muted active:scale-[0.98]";

  protected readonly cegsService = inject(CegsService);
  protected readonly cegs = this.cegsService.cegs;
  protected readonly repasses = this.cegsService.pagamentos;
  protected readonly filtro = signal<CegStatus | "TODAS">("TODAS");
  protected readonly criarOpen = signal(false);
  protected readonly repassesCeg = signal<CegGOM | null>(null);
  protected readonly novidadesCeg = signal<CegGOM | null>(null);
  protected readonly editarCeg = signal<CegGOM | null>(null);
  protected readonly filaCeg = signal<FiltroRepasseCeg>("TODAS");
  /** CEGs com o painel de detalhes (itens + claims) aberto. */
  protected readonly expandidas = signal<ReadonlySet<string>>(new Set());
  private readonly filaSection = viewChild.required("filaSection", { read: ElementRef });

  protected readonly filtradas = computed(() => {
    const filtro = this.filtro();
    return filtro === "TODAS" ? this.cegs() : this.cegs().filter((c) => c.status === filtro);
  });

  protected readonly repassesDoModal = computed(() => {
    const ceg = this.repassesCeg();
    return ceg ? (this.repasses()[ceg.id] ?? []) : [];
  });

  protected filtroClass(value: CegStatus | "TODAS"): string {
    return `shrink-0 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.filtro() === value
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }

  /** Pagamentos da CEG (nem toda CEG tem). */
  protected repassesDa(cegId: string): Repasse[] {
    return this.repasses()[cegId] ?? [];
  }

  protected repassesPend(cegId: string): number {
    return (this.repasses()[cegId] ?? []).filter((r) => r.status !== "PAGO").length;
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

  protected stepClass(ceg: CegGOM, s: CegStatus): string {
    return `h-1.5 flex-1 rounded-full transition-all ${
      CEG_STATUS_META[s].step <= CEG_STATUS_META[ceg.status].step ? "bg-primary" : "bg-muted"
    }`;
  }

  protected async onStatusChange(ceg: CegGOM, e: Event): Promise<void> {
    const status = inputValue(e) as CegStatus;
    // Controlado: o select só muda junto com o dado salvo
    (e.target as HTMLSelectElement).value = ceg.status;
    await this.avisos.tentar(this.cegsService.editar(ceg.id, { status }));
  }

  /** O modal já criou a CEG (com itens e agenda): abre o card dela já expandido. */
  protected handleCriar(id: string): void {
    this.filtro.set("TODAS");
    this.expandidas.update((prev) => new Set(prev).add(id));
  }
}
