import { CdkMenu, CdkMenuGroup, CdkMenuItem, CdkMenuTrigger } from "@angular/cdk/menu";
import type { ConnectedPosition } from "@angular/cdk/overlay";
import { Component, computed, inject, input, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import {
  MAX_CONTAS,
  ROTA_INICIO,
  type AuthUser,
  type ContaConectada,
  type UserRole,
} from "@/lib/auth";
import { PAPEL_LABEL, type ComunidadeDaConta } from "@/lib/comunidade-types";
import { CLUB, ROTA_COMUNIDADES, ROTA_SHOP } from "@/lib/club";
import { rotaPerfil } from "@/lib/perfil";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { SuporteService } from "@/services/suporte.service";
import { THEME_META, ThemeService, type AppMode, type ColorTheme } from "@/services/theme.service";
import { TutorialService } from "@/services/tutorial.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { ItemMenuAbertoDirective } from "@/shared/item-menu-aberto.directive";

/** Alinhado à direita do gatilho, 8px abaixo. */
const POSICAO: ConnectedPosition[] = [
  { originX: "end", originY: "bottom", overlayX: "end", overlayY: "top", offsetY: 8 },
];

/** Telas de configuração; as com `role` só aparecem para ele. */
export const CONFIGURACOES: { to: string; label: string; icone: IconeNome; role?: UserRole }[] = [
  { to: "/ajustes", label: "ajustes da comunidade", icone: "home", role: "GOM" },
  { to: "/configuracoes", label: "configurações", icone: "all-application", role: "ADMIN" },
  { to: "/preferencias", label: "preferências", icone: "setting-two" },
];

/** Menu da foto: comunidades, perfil, configurações, cores, claro/escuro, contas conectadas e saída. */
@Component({
  selector: "app-menu-conta",
  imports: [
    AvatarComponent,
    CdkMenu,
    CdkMenuGroup,
    CdkMenuItem,
    CdkMenuTrigger,
    IconeSolidoDirective,
    ItemMenuAbertoDirective,
    RouterLink,
  ],
  templateUrl: "./menu-conta.component.html",
  styleUrl: "./menu-conta.component.scss",
})
export class MenuContaComponent {
  private readonly auth = inject(AuthService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly comunidade = inject(ComunidadeService);
  protected readonly tema = inject(ThemeService);
  protected readonly tutorial = inject(TutorialService);

  readonly user = input.required<AuthUser>();

  private readonly suporte = inject(SuporteService);
  /** Respostas da KNODORI ainda não lidas. Na administração, elas contam no ícone do header. */
  protected readonly respostas = computed(() =>
    this.user().role === "ADMIN" ? 0 : this.suporte.naoLidas(),
  );

  /**
   * Comunidades entre as quais a conta pode trocar, com o papel dela em cada uma. A de cuja equipe
   * ela faz parte aparece duas vezes: para gerir e para comprar.
   */
  protected readonly comunidades = computed(() => {
    const lista = this.comunidade.recursoMinhas.valor();
    const daEquipe = new Set(lista.filter((c) => c.papel !== "JOINER").map((c) => c.id));
    return lista.map((c) => ({
      ...c,
      detalhe: !c.participa
        ? "você saiu · suas compras continuam aqui"
        : c.papel === "JOINER" && daEquipe.has(c.id)
          ? "joiner · suas compras"
          : PAPEL_LABEL[c.papel],
    }));
  });

  protected readonly configuracoes = computed(() =>
    CONFIGURACOES.filter((c) => !c.role || c.role === this.user().role),
  );

  /** Contas conectadas neste aparelho. Lidas ao abrir o menu. */
  private readonly contas = signal<ContaConectada[]>([]);
  protected readonly outrasContas = computed(() => this.contas().filter((c) => !c.atual));
  protected readonly podeAdicionar = computed(() => this.contas().length < MAX_CONTAS);

  protected readonly posicao = POSICAO;
  protected readonly CLUB = CLUB;
  protected readonly ROTA_SHOP = ROTA_SHOP;
  protected readonly ROTA_COMUNIDADES = ROTA_COMUNIDADES;
  protected readonly modos: { valor: AppMode; label: string; icone: IconeNome }[] = [
    { valor: "light", label: "claro", icone: "sun-one" },
    { valor: "dark", label: "escuro", icone: "moon" },
  ];
  protected readonly temas = (Object.keys(THEME_META) as ColorTheme[]).map((id) => {
    const [a, b, c] = THEME_META[id].palette;
    return {
      id,
      label: THEME_META[id].label,
      cores: `linear-gradient(90deg, ${a} 0 33.33%, ${b} 33.33% 66.66%, ${c} 66.66%)`,
    };
  });
  protected readonly temaAtual = computed(() => THEME_META[this.tema.colorTheme()].label);

  /** Link do próprio perfil (sem o @). */
  protected readonly meuPerfil = computed(() => rotaPerfil(this.user().username));

  protected async lerContas(): Promise<void> {
    // Sem a lista, o resto do menu continua funcionando
    await this.auth.contas().then(
      (c) => this.contas.set(c),
      () => undefined,
    );
  }

  protected trocarConta(id: string): void {
    void this.avisos.tentar(this.auth.trocarConta(id));
  }

  protected trocarComunidade(c: ComunidadeDaConta): void {
    const como = c.papel === "JOINER" ? "JOINER" : "EQUIPE";
    // Já aberta: só volta para ela (de dentro do dori.club, por exemplo)
    if (c.ativa) void this.router.navigateByUrl(ROTA_INICIO);
    else void this.avisos.tentar(this.auth.trocarComunidade(c.id, undefined, como));
  }

  protected sairDeTodas(): void {
    void this.avisos.tentar(this.auth.sairDeTodas());
  }

  /** Com outra conta conectada, avisa antes: o app continua aberto nela. */
  protected async sair(): Promise<void> {
    const [proxima] = this.outrasContas();
    if (proxima) {
      const ok = await this.confirm.confirmar({
        titulo: `sair de ${this.user().username}?`,
        mensagem: `só esta conta sai deste aparelho. o app continua em ${proxima.username || proxima.nome}.`,
        confirmar: "sair desta conta",
        icone: "open-door",
      });
      if (!ok) return;
    }
    await this.auth.signOut();
    void this.router.navigateByUrl("/login", { replaceUrl: true });
  }
}
