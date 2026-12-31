import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import { Router } from "@angular/router";

import { IconeAnimadoComponent } from "@/shared/icone-animado/icone-animado.component";
import { semEmojiFinal } from "@/lib/utils";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  CATEGORIA_DO_TIPO,
  FILTROS_NOTIFICACAO,
  quandoNotificacao,
  type CategoriaNotificacao,
  type FiltroNotificacao,
  type Notificacao,
  type TipoNotificacao,
} from "@/lib/notificacoes-types";
import { AuthService } from "@/services/auth.service";
import { NotificacoesService } from "@/services/notificacoes.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { DialogComponent } from "@/shared/dialog.component";

import { VisivelDirective } from "@/shared/visivel.directive";

/** Itens por "página" da lista infinita. */
const PAGINA = 15;

const COR_CATEGORIA: Record<CategoriaNotificacao, string> = {
  CLAIMS: "bg-pink-100 text-pink-700 dark:bg-pink-500/15 dark:text-pink-300",
  PACOTES: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  CEGS: "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  FINANCEIRO: "bg-lime-100 text-lime-700 dark:bg-lime-500/15 dark:text-lime-300",
  GERAL: "bg-muted text-muted-foreground",
};

const COR_ALERTA = "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300";

/** Tipos que fogem da cor da categoria (alertas pedem atenção). */
const COR_TIPO: Partial<Record<TipoNotificacao, string>> = {
  PACOTE_AGUARDANDO: COR_ALERTA,
  CONSOLIDACAO_PRAZO: COR_ALERTA,
  PRAZO_PAGAMENTO: COR_ALERTA,
  MENSAGEM: "bg-primary/10 text-primary",
  VITRINE_NOVO: COR_CATEGORIA.CLAIMS,
  VITRINE_SALE: COR_CATEGORIA.CLAIMS,
};

const ICONE_TIPO: Record<TipoNotificacao, IconeNome> = {
  CLAIM_ABRE_EM_BREVE: "alarm-clock",
  CLAIM_ABERTO: "five-five",
  CLAIM_NOVO: "five-five",
  CLAIM_DECIDIDO: "five-five",
  CLAIM_ITEM: "gift",
  REPASSE: "transfer",
  VITRINE_NOVO: "shop",
  VITRINE_SALE: "percentage",
  ANUNCIO_INTERESSE: "like",
  PACOTE_NOVO: "box",
  PACOTE_STATUS: "transporter",
  PACOTE_AGUARDANDO: "caution",
  CEG_STATUS: "airplane",
  CEG_NOVIDADE: "announcement",
  CONSOLIDACAO_PRAZO: "alarm-clock",
  PEDIDO_NOVO: "shopping",
  PEDIDO_STATUS: "shopping-bag",
  COTACAO_FRETE: "wallet",
  PRAZO_PAGAMENTO: "alarm-clock",
  COMPROVANTE_ENVIADO: "bill",
  PAGAMENTO_CONFIRMADO: "success",
  COBRANCA: "wallet",
  MENSAGEM: "message",
  MODERACAO: "shield",
};

/**
 * Central de notificações: bottom sheet no celular, painel suspenso sob o sino no desktop.
 * Abas por categoria, lista infinita, "marcar todas como lidas", "limpar lidas" e toque que leva
 * direto à tela do item.
 */
@Component({
  selector: "app-central-notificacoes",
  imports: [IconeAnimadoComponent, IconeSolidoDirective, DialogComponent, VisivelDirective],
  templateUrl: "./central-notificacoes.component.html",
  styleUrl: "./central-notificacoes.component.scss",
})
export class CentralNotificacoesComponent {
  readonly open = input.required<boolean>();
  readonly closed = output<void>();

  protected readonly notificacoes = inject(NotificacoesService);
  private readonly avisos = inject(AvisosService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly filtros = FILTROS_NOTIFICACAO;
  protected readonly semEmojiFinal = semEmojiFinal;

  /** Logos que não carregaram: o aviso volta a mostrar só o ícone. */
  protected readonly semLogo = signal<string[]>([]);
  protected logoFalhou(src: string): void {
    this.semLogo.update((l) => [...l, src]);
  }

  protected readonly filtro = signal<FiltroNotificacao>("TODAS");
  private readonly limite = signal(PAGINA);

  protected readonly doFiltro = computed(() => this.notificacoes.filtrar(this.filtro()));
  protected readonly lista = computed(() => this.doFiltro().slice(0, this.limite()));
  protected readonly temMais = computed(() => this.doFiltro().length > this.limite());
  protected readonly naoLidasDoFiltro = computed(
    () => this.notificacoes.naoLidasPorFiltro()[this.filtro()],
  );
  protected readonly lidasDoFiltro = computed(() => this.doFiltro().some((n) => !!n.readAt));

  constructor() {
    // Cada abertura começa do topo, na aba "todas"
    effect(() => {
      if (this.open()) {
        this.filtro.set("TODAS");
        this.limite.set(PAGINA);
      }
    });
  }

  protected escolher(f: FiltroNotificacao): void {
    this.filtro.set(f);
    this.limite.set(PAGINA);
  }

  protected marcarTodas(): void {
    void this.avisos.tentar(this.notificacoes.marcarTodasLidas(this.filtro()));
  }

  protected limpar(): void {
    void this.avisos.tentar(this.notificacoes.limparLidas(this.filtro()));
  }

  protected carregarMais(): void {
    if (this.temMais()) this.limite.update((l) => l + PAGINA);
  }

  protected async abrir(n: Notificacao): Promise<void> {
    // Se falhar, ela só continua como não lida
    const lida = this.notificacoes.marcarLida(n.id).catch(() => undefined);
    this.closed.emit();
    if (n.comunidade) {
      await lida;
      await this.avisos.tentar(
        this.auth.trocarComunidade(n.comunidade.id, n.linkUrl, n.comunidade.como),
      );
      return;
    }
    if (n.linkUrl) void this.router.navigateByUrl(n.linkUrl);
  }

  protected visual(n: Notificacao): { icone: IconeNome; cls: string } {
    return {
      icone: ICONE_TIPO[n.type] ?? "remind",
      cls: COR_TIPO[n.type] ?? COR_CATEGORIA[CATEGORIA_DO_TIPO[n.type]],
    };
  }

  protected quando(n: Notificacao): string {
    return quandoNotificacao(n.createdAt);
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected filtroClass(f: FiltroNotificacao): string {
    return `flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3 py-1.5 text-xs font-medium transition ${
      this.filtro() === f
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
