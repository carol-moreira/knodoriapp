import { CdkMenu, CdkMenuItem, CdkMenuTrigger } from "@angular/cdk/menu";
import type { ConnectedPosition } from "@angular/cdk/overlay";
import { Component, ElementRef, computed, effect, inject, signal, viewChild } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink, RouterOutlet } from "@angular/router";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { filter, map } from "rxjs";
import type { UserRole } from "@/lib/auth";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { ThemeService } from "@/services/theme.service";
import { ClaimsService } from "@/services/claims.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { EnviosService } from "@/services/envios.service";
import { MensagensService } from "@/services/mensagens.service";
import { ModeracaoService } from "@/services/moderacao.service";
import { NotificacoesService } from "@/services/notificacoes.service";
import { TutorialService } from "@/services/tutorial.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { CentralNotificacoesComponent } from "./central-notificacoes/central-notificacoes.component";

// ---------------------------------------------------------------------------
// Rotas que renderizam sem header/footer (tela cheia)
// ---------------------------------------------------------------------------

const FULL_PAGE_ROUTES = ["/login", "/onboarding", "/esqueci-senha", "/redefinir-senha"];

// ---------------------------------------------------------------------------
// Nav items por role
// ---------------------------------------------------------------------------

type NavItem = {
  to: string;
  label: string;
  icon: IconeNome;
  exact?: boolean;
  /** Rótulo curto da barra inferior (celular). */
  curto?: string;
};

/** Itens fixos na barra inferior do celular; o resto vai para o "mais". */
const ITENS_BARRA = 4;

/** Mensagens ficam num ícone próprio no header (junto às notificações), fora da nav. */
const ROTA_MENSAGENS = "/mensagens";
const ROLES_COM_MENSAGENS: readonly UserRole[] = ["GOM", "JOINER"];

export const NAV_BY_ROLE: Record<UserRole, NavItem[]> = {
  ADMIN: [
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/metricas", label: "métricas", icon: "chart-histogram-two" },
    { to: "/usuarios", label: "contas", icon: "peoples" },
    { to: "/configuracoes", label: "configurações", curto: "config.", icon: "setting-two" },
  ],
  GOM: [
    // Os 4 primeiros ficam na barra inferior do celular
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/cegs", label: "CEGs", icon: "layers" },
    { to: "/claims", label: "claims", icon: "five-five" },
    { to: "/fila", label: "fila mercari", curto: "fila", icon: "shopping-bag" },
    { to: "/itens", label: "banco de itens", curto: "itens", icon: "cube-four" },
    { to: "/envios", label: "envios", icon: "transporter" },
    { to: "/feedbacks", label: "feedbacks", icon: "star" },
    { to: "/financeiro", label: "financeiro", icon: "chart-histogram-two" },
    { to: "/membros", label: "joiners", icon: "peoples" },
    { to: "/ajustes", label: "ajustes", icon: "setting-two" },
  ],
  JOINER: [
    // Os 4 primeiros ficam na barra inferior do celular
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/vitrine", label: "vitrine", icon: "shop" },
    { to: "/claims", label: "claims", icon: "five-five" },
    { to: "/compras", label: "minhas compras", curto: "compras", icon: "shopping-bag" },
    { to: "/envios", label: "envios", icon: "transporter" },
    { to: "/cegs", label: "minhas CEGs", curto: "CEGs", icon: "layers" },
    { to: "/feedbacks", label: "feedbacks", icon: "star" },
    { to: "/calculadora", label: "calculadora", icon: "calculator" },
    { to: "/financeiro", label: "financeiro", icon: "wallet" },
  ],
};

/** Dropdown alinhado à direita do gatilho, 8px abaixo (align="end", sideOffset={8}). */
const MENU_POSITION: ConnectedPosition[] = [
  { originX: "end", originY: "bottom", overlayX: "end", overlayY: "top", offsetY: 8 },
  { originX: "end", originY: "top", overlayX: "end", overlayY: "bottom", offsetY: -8 },
];

/** Dropdown "mais" da nav do desktop, alinhado à esquerda do gatilho. */
const NAV_MAIS_POSITION: ConnectedPosition[] = [
  { originX: "start", originY: "bottom", overlayX: "start", overlayY: "top", offsetY: 8 },
  { originX: "end", originY: "bottom", overlayX: "end", overlayY: "top", offsetY: 8 },
];

/** gap-0.5 entre os itens e p-1 da pílula da nav (px). */
const NAV_GAP = 2;
const NAV_PADDING = 8;

@Component({
  selector: "app-layout",
  imports: [
    RouterOutlet,
    RouterLink,
    CdkMenu,
    CdkMenuItem,
    CdkMenuTrigger,
    DialogComponent,
    IconeSolidoDirective,
    AvatarComponent,
    CentralNotificacoesComponent,
  ],
  templateUrl: "./layout.component.html",
  styleUrl: "./layout.component.scss",
})
export class LayoutComponent {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly tema = inject(ThemeService);

  protected readonly notificacoes = inject(NotificacoesService);
  protected readonly mensagens = inject(MensagensService);
  protected readonly tutorial = inject(TutorialService);
  private readonly claims = inject(ClaimsService);
  private readonly moderacao = inject(ModeracaoService);
  private readonly envios = inject(EnviosService);
  private readonly comunidade = inject(ComunidadeService);
  protected readonly menuPosition = MENU_POSITION;
  protected readonly navMaisPosition = NAV_MAIS_POSITION;

  /** Sheet "mais" da barra inferior (celular). */
  protected readonly maisOpen = signal(false);
  /** Central de notificações. */
  protected readonly notifOpen = signal(false);
  protected readonly logoFailed = signal(false);

  /** pathname atual (sem query/hash). */
  protected readonly path = toSignal(
    this.router.events.pipe(
      filter((e): e is NavigationEnd => e instanceof NavigationEnd),
      map((e) => stripPath(e.urlAfterRedirects)),
    ),
    { initialValue: stripPath(this.router.url) },
  );

  // Telas de autenticação não usam o shell com header/footer
  protected readonly isFullPage = computed(() => {
    const path = this.path();
    return FULL_PAGE_ROUTES.some((r) => path === r || path.startsWith(r + "/"));
  });

  protected readonly nav = computed(() => {
    const user = this.auth.user();
    return user ? NAV_BY_ROLE[user.role] : [];
  });

  /** Barra inferior: até 5 itens cabem inteiros; com mais, 4 + botão "mais". */
  protected readonly navBarra = computed(() => {
    const nav = this.nav();
    return nav.length <= ITENS_BARRA + 1 ? nav : nav.slice(0, ITENS_BARRA);
  });
  protected readonly navMais = computed(() => this.nav().slice(this.navBarra().length));
  protected readonly maisAtivo = computed(() => this.navMais().some((i) => this.isActive(i)));
  /** Algum item do "mais" tem pendência (ponto no botão). */
  protected readonly maisPendente = computed(() => this.navMais().some((i) => this.badge(i) > 0));
  protected readonly colunasBarra = computed(
    () => `repeat(${this.navBarra().length + (this.navMais().length ? 1 : 0)}, minmax(0, 1fr))`,
  );

  // ── Nav do desktop: os itens que não cabem vão para o dropdown "mais" ──

  private readonly navArea = viewChild<ElementRef<HTMLElement>>("navArea");
  private readonly navMedida = viewChild<ElementRef<HTMLElement>>("navMedida");
  /** Quantos itens da nav cabem na barra do desktop. */
  private readonly navCabem = signal(Number.POSITIVE_INFINITY);
  protected readonly navDesktop = computed(() => this.nav().slice(0, this.navCabem()));
  protected readonly navDesktopMais = computed(() => this.nav().slice(this.navCabem()));
  protected readonly desktopMaisAtivo = computed(() =>
    this.navDesktopMais().some((i) => this.isActive(i)),
  );
  protected readonly desktopMaisPendente = computed(() =>
    this.navDesktopMais().some((i) => this.badge(i) > 0),
  );

  constructor() {
    // Tudo antes de entrar no app (login, senha, cadastro, termos) usa o visual padrão
    effect(() => {
      this.tema.setNeutro(
        this.isFullPage() ||
          this.auth.status() === "unauthenticated" ||
          this.auth.needsOnboarding(),
      );
    });
    // Remede quando a área muda de largura ou quando os itens mudam (role, badges, breakpoint)
    effect((onCleanup) => {
      const area = this.navArea()?.nativeElement;
      const medida = this.navMedida()?.nativeElement;
      if (!area || !medida) return;
      const ro = new ResizeObserver(() => this.medirNav(area, medida));
      ro.observe(area);
      ro.observe(medida);
      onCleanup(() => ro.disconnect());
    });
  }

  private medirNav(area: HTMLElement, medida: HTMLElement): void {
    const itens = [...medida.children] as HTMLElement[];
    // O último filho da medição é o botão "mais"
    const mais = itens.pop()?.offsetWidth ?? 0;
    const larguras = itens.map((el) => el.offsetWidth);
    const disponivel = area.clientWidth - NAV_PADDING;
    const ocupa = (n: number) =>
      larguras.slice(0, n).reduce((t, w) => t + w, 0) + Math.max(0, n - 1) * NAV_GAP;
    if (ocupa(larguras.length) <= disponivel) {
      this.navCabem.set(larguras.length);
      return;
    }
    let n = larguras.length - 1;
    while (n > 0 && ocupa(n) + NAV_GAP + mais > disponivel) n--;
    this.navCabem.set(n);
  }

  protected navItemClass(ativo: boolean): string {
    return `relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition xl:px-3.5 xl:text-sm ${
      ativo
        ? "bg-primary text-primary-foreground shadow"
        : "text-foreground/70 hover:text-foreground"
    }`;
  }

  /** Título da página no header do celular. */
  protected readonly tituloAtual = computed(() => {
    const item = this.nav().find((i) => this.isActive(i));
    if (item) return item.label;
    const path = this.path();
    if (path === this.mensagensRota()) return "mensagens";
    if (path.startsWith("/perfil/")) return "perfil";
    return path === "/preferencias" ? "preferências" : "KNODORI";
  });

  protected readonly mensagensRota = computed(() => {
    const user = this.auth.user();
    return user && ROLES_COM_MENSAGENS.includes(user.role) ? ROTA_MENSAGENS : null;
  });

  /** Link do próprio perfil (sem o @). */
  protected readonly meuPerfil = computed(() => rotaPerfil(this.auth.user()?.username ?? ""));

  /** Contador no item da navegação. Os caminhos são comuns aos roles: decide pelo role também. */
  protected badge(item: NavItem): number {
    switch (`${this.auth.user()?.role} ${item.to}`) {
      case "GOM /claims":
        return this.claims.pendentes().length;
      case "GOM /envios":
        return this.envios.pendentesGom().length;
      case "JOINER /envios":
        return this.envios.pendentesJoiner().length;
      case "GOM /membros":
        return this.comunidade.pedidosEntrada().length;
      case "ADMIN /usuarios":
        return this.moderacao.pendentes().length + this.comunidade.cadastros().length;
      default:
        return 0;
    }
  }

  protected isActive(item: NavItem): boolean {
    const path = this.path();
    return item.exact
      ? path === item.to || path === item.to + "/"
      : path === item.to || path.startsWith(item.to + "/");
  }

  protected async handleSignOut(): Promise<void> {
    await this.auth.signOut();
    void this.router.navigateByUrl("/login", { replaceUrl: true });
  }
}

function stripPath(url: string): string {
  return url.split(/[?#]/)[0] || "/";
}
