import { CdkMenu, CdkMenuGroup, CdkMenuItem, CdkMenuTrigger } from "@angular/cdk/menu";
import type { ConnectedPosition } from "@angular/cdk/overlay";
import { Component, computed, effect, inject, linkedSignal, signal } from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { NavigationEnd, Router, RouterLink, RouterOutlet } from "@angular/router";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { filter, map } from "rxjs";
import type { UserRole } from "@/lib/auth";
import { CLUB, ROTA_COMUNIDADES, ROTA_SHOP, ROTA_SOCIAL } from "@/lib/club";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { ThemeService } from "@/services/theme.service";
import { ClaimsService } from "@/services/claims.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { EnviosService } from "@/services/envios.service";
import { MensagensService } from "@/services/mensagens.service";
import { ModeracaoService } from "@/services/moderacao.service";
import { NotificacoesService } from "@/services/notificacoes.service";
import { SuporteService } from "@/services/suporte.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { CentralNotificacoesComponent } from "./central-notificacoes/central-notificacoes.component";
import { CONFIGURACOES, MenuContaComponent } from "./menu-conta/menu-conta.component";

// ---------------------------------------------------------------------------
// Rotas que renderizam sem header/footer (tela cheia)
// ---------------------------------------------------------------------------

const FULL_PAGE_ROUTES = [
  "/login",
  "/onboarding",
  "/esqueci-senha",
  "/redefinir-senha",
  "/abrir",
  "/acesso",
];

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
  /** Assunto no menu (hambúrguer). Sem grupo, o item fica em evidência na barra. */
  grupo?: string;
};

/**
 * O chat fica num ícone próprio no header (junto às notificações), fora da nav: o da comunidade ou,
 * para a administração, o suporte. GOM e joiner abrem o suporte pelo menu da foto.
 */
const ROTA_MENSAGENS = "/mensagens";
const ROTA_SUPORTE = "/suporte";

/** As configurações (preferências, ajustes, configurações) ficam no menu da foto, fora da nav. */
export const NAV_BY_ROLE: Record<UserRole, NavItem[]> = {
  ADMIN: [
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/metricas", label: "métricas", icon: "chart-histogram-two" },
    { to: "/comunidades", label: "comunidades", icon: "home" },
    { to: "/usuarios", label: "contas", icon: "peoples" },
  ],
  GOM: [
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/financeiro", label: "financeiro", icon: "chart-histogram-two" },
    { to: "/claims", label: "claims", icon: "five-five" },
    { to: "/cegs", label: "CEGs", icon: "layers" },
    { to: "/fila", label: "fila mercari", icon: "shopping-bag", grupo: "pedidos e itens" },
    { to: "/itens", label: "banco de itens", icon: "cube-four", grupo: "pedidos e itens" },
    { to: "/meus-itens", label: "meus itens", icon: "like", grupo: "pedidos e itens" },
    { to: "/envios", label: "envios", icon: "transporter", grupo: "entregas" },
    { to: "/feedbacks", label: "feedbacks", icon: "star", grupo: "entregas" },
    { to: "/membros", label: "joiners", icon: "peoples", grupo: "comunidade" },
  ],
  JOINER: [
    { to: "/inicio", label: "dashboard", curto: "início", icon: "all-application", exact: true },
    { to: "/financeiro", label: "financeiro", icon: "wallet" },
    { to: "/claims", label: "claims", icon: "five-five" },
    { to: "/cegs", label: "minhas CEGs", curto: "CEGs", icon: "layers" },
    { to: "/vitrine", label: "vitrine", icon: "shop", grupo: "compras" },
    { to: "/compras", label: "minhas compras", icon: "shopping-bag", grupo: "compras" },
    { to: "/calculadora", label: "calculadora", icon: "calculator", grupo: "compras" },
    { to: "/envios", label: "envios", icon: "transporter", grupo: "entregas" },
    { to: "/feedbacks", label: "feedbacks", icon: "star", grupo: "entregas" },
  ],
};

/** dori.club: a plataforma inteira, no lugar da navegação da comunidade. Só entra pelo menu da foto. */
const navClub = (username: string): NavItem[] => [
  { to: ROTA_SHOP, label: "joiner shop", icon: "shopping" },
  { to: ROTA_SOCIAL, label: "social", icon: "peoples" },
  { to: ROTA_COMUNIDADES, label: "comunidades", icon: "home" },
  { to: rotaPerfil(username).join("/"), label: "meu perfil", curto: "perfil", icon: "people" },
  { to: "/inicio", label: "voltar ao app", curto: "voltar", icon: "left-two", exact: true },
];

/** Menu da nav do desktop, alinhado à esquerda do gatilho. */
const MENU_POSITION: ConnectedPosition[] = [
  { originX: "start", originY: "bottom", overlayX: "start", overlayY: "top", offsetY: 8 },
  { originX: "end", originY: "bottom", overlayX: "end", overlayY: "top", offsetY: 8 },
];

@Component({
  selector: "app-layout",
  imports: [
    RouterOutlet,
    RouterLink,
    CdkMenu,
    CdkMenuGroup,
    CdkMenuItem,
    CdkMenuTrigger,
    DialogComponent,
    IconeSolidoDirective,
    CentralNotificacoesComponent,
    MenuContaComponent,
  ],
  templateUrl: "./layout.component.html",
  styleUrl: "./layout.component.scss",
})
export class LayoutComponent {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly tema = inject(ThemeService);

  protected readonly notificacoes = inject(NotificacoesService);
  private readonly mensagens = inject(MensagensService);
  private readonly suporte = inject(SuporteService);
  private readonly claims = inject(ClaimsService);
  private readonly moderacao = inject(ModeracaoService);
  private readonly envios = inject(EnviosService);
  private readonly comunidade = inject(ComunidadeService);
  protected readonly menuPosition = MENU_POSITION;

  /** Sheet do menu, aberto pela barra inferior (celular). */
  protected readonly menuOpen = signal(false);
  /** Central de notificações. */
  protected readonly notifOpen = signal(false);
  /** Imagens que não carregaram: a logo da comunidade dá lugar à da KNODORI, e ela a um ícone. */
  private readonly logosComFalha = signal<string[]>([]);
  protected logoFalhou(src: string): void {
    this.logosComFalha.update((l) => [...l, src]);
  }
  protected readonly logo = computed(() =>
    [this.noClub() ? undefined : this.auth.user()?.comunidadeLogo, "/images/init/logo.svg"].find(
      (src) => src && !this.logosComFalha().includes(src),
    ),
  );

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

  /** Um perfil aberto a partir do dori.club continua nele. */
  protected readonly noClub = linkedSignal<string, boolean>({
    source: this.path,
    computation: (path, antes) =>
      path.startsWith("/club/") || (path.startsWith("/perfil/") && !!antes?.value),
  });

  protected readonly nav = computed(() => {
    const user = this.auth.user();
    if (!user) return [];
    return this.noClub() ? navClub(user.username) : NAV_BY_ROLE[user.role];
  });

  /** Itens em evidência: na barra do header (desktop) e na barra inferior (celular). */
  protected readonly navBarra = computed(() => this.nav().filter((i) => !i.grupo));
  /** O resto fica no menu, por assunto. */
  protected readonly navGrupos = computed(() => {
    const grupos = new Map<string, NavItem[]>();
    for (const item of this.nav()) {
      if (item.grupo) grupos.set(item.grupo, [...(grupos.get(item.grupo) ?? []), item]);
    }
    return [...grupos].map(([titulo, itens]) => ({ titulo, itens }));
  });
  private readonly navMenu = computed(() => this.nav().filter((i) => i.grupo));
  protected readonly menuAtivo = computed(() => this.navMenu().some((i) => this.isActive(i)));
  /** Soma das pendências dos itens do menu, mostrada no botão. */
  protected readonly menuPendentes = computed(() =>
    this.navMenu().reduce((t, i) => t + this.badge(i), 0),
  );
  protected readonly colunasBarra = computed(
    () => `repeat(${this.navBarra().length + (this.navGrupos().length ? 1 : 0)}, minmax(0, 1fr))`,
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
  }

  protected navItemClass(ativo: boolean): string {
    return `relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill px-3 py-2 text-[13px] font-medium transition xl:px-3.5 xl:text-sm ${
      ativo
        ? "bg-primary text-primary-foreground shadow"
        : "text-foreground/70 hover:text-foreground"
    }`;
  }

  /** Ao lado da logo, no computador: a comunidade aberta; sem uma, a KNODORI. */
  protected readonly nomeNoTopo = computed(() =>
    this.noClub() ? CLUB : this.auth.user()?.comunidadeNome || "KNODORI",
  );

  /** No header do celular: o dori.club ou, com mais de uma comunidade, a que está aberta. */
  protected readonly ondeEstou = computed(() =>
    this.noClub()
      ? CLUB
      : this.comunidade.recursoMinhas.valor().length > 1
        ? this.auth.user()?.comunidadeNome
        : undefined,
  );

  /** Título da página no header do celular. */
  protected readonly tituloAtual = computed(() => {
    const item = this.nav().find((i) => this.isActive(i));
    if (item) return item.label;
    const path = this.path();
    if (path === ROTA_SUPORTE) return "suporte";
    if (path === ROTA_MENSAGENS) return "mensagens";
    if (path.startsWith("/perfil/")) return "perfil";
    return CONFIGURACOES.find((c) => c.to === path)?.label ?? "KNODORI";
  });

  /** Ícone de chat do header. */
  protected readonly chat = computed(() =>
    this.auth.user()?.role === "ADMIN"
      ? { rota: ROTA_SUPORTE, label: "suporte", naoLidas: this.suporte.naoLidas() }
      : { rota: ROTA_MENSAGENS, label: "mensagens", naoLidas: this.mensagens.naoLidas() },
  );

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
}

function stripPath(url: string): string {
  return url.split(/[?#]/)[0] || "/";
}
