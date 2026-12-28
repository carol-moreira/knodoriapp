import { Component, computed, effect, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import {
  Calculator,
  ChevronRight,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Gem,
  MessageCircle,
  Package,
  ShoppingBag,
  TrendingUp,
  Truck,
  type LucideIconData,
} from "lucide-angular";
import { ITEM_META, type ItemKey, type SolicitacaoGOM } from "@/lib/gom-types";
import { AuthService } from "@/services/auth.service";
import { ExtratoService } from "@/services/extrato.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { CadastrarComunidadeComponent } from "@/components/joiner/cadastrar-comunidade/cadastrar-comunidade.component";
import { EntrarComunidadeComponent } from "@/components/joiner/entrar-comunidade/entrar-comunidade.component";
import { ComunidadeService } from "@/services/comunidade.service";
import { IconDirective } from "@/shared/icon.directive";

/** Preferência "esconder valores" da tela inicial, lembrada entre visitas. */
const OCULTAR_VALORES_KEY = "knodori-ocultar-valores";

type Accent = "primary" | "blue" | "emerald" | "neutral";

const ACCENT: Record<Accent, { icon: string }> = {
  primary: { icon: "text-primary" },
  blue: { icon: "text-blue-500" },
  emerald: { icon: "text-lime-500" },
  neutral: { icon: "text-muted-foreground" },
};

interface MetricCard {
  icon: LucideIconData;
  label: string;
  value: string;
  /** Valor em reais — fica escondido enquanto o olho estiver fechado. */
  money: boolean;
  to: string;
  accent: Accent;
  alert: boolean;
  small: boolean;
}

interface ShortcutCard {
  icon: LucideIconData;
  label: string;
  desc: string;
  to: string;
}

function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function lerOcultarValores(): boolean {
  try {
    return localStorage.getItem(OCULTAR_VALORES_KEY) !== "0";
  } catch {
    return true;
  }
}

@Component({
  selector: "app-joiner-dashboard",
  imports: [CadastrarComunidadeComponent, EntrarComunidadeComponent, IconDirective, RouterLink],
  templateUrl: "./joiner-dashboard.component.html",
  styleUrl: "./joiner-dashboard.component.scss",
})
export class JoinerDashboardComponent {
  protected readonly auth = inject(AuthService);
  private readonly pedidos = inject(PedidosMercariService);
  private readonly extrato = inject(ExtratoService);
  private readonly comunidade = inject(ComunidadeService);

  protected readonly semComunidade = computed(
    () =>
      this.comunidade.recursoMinhas.estado() === "pronto" && this.comunidade.minhas().length === 0,
  );

  protected readonly icons = { ChevronRight, CreditCard, Eye, EyeOff, Gem, Package, Truck };

  /** Valores em reais escondidos por padrão; o botão de olho alterna. */
  protected readonly ocultarValores = signal(lerOcultarValores());

  private readonly meusPedidos = computed(() => {
    const userId = this.auth.user()?.id;
    return userId ? this.pedidos.solicitacoes().filter((s) => s.joinerId === userId) : [];
  });

  protected readonly pagamentosAguardando = computed(() =>
    this.meusPedidos().filter((s) => s.status === "AGUARDANDO_PAGAMENTO"),
  );

  /** Caixa saiu da warehouse e ainda não foi liberada para envio nacional. */
  protected readonly emTransito = computed(() =>
    this.meusPedidos().filter((s) => s.status === "CAIXA_FECHADA" || s.status === "CHEGOU_GOM"),
  );

  protected readonly metricCards = computed<MetricCard[]>(() => {
    const pedidos = this.meusPedidos();
    const ativos = pedidos.filter((s) => s.status !== "ENVIO_LIBERADO").length;
    const aguardando = this.pagamentosAguardando().length;
    const finalizados = pedidos.length - ativos;

    return [
      {
        icon: ShoppingBag,
        label: "ativos",
        value: String(ativos),
        money: false,
        to: "/compras",
        accent: "primary",
        alert: false,
        small: false,
      },
      {
        icon: CreditCard,
        label: "aguardando PIX",
        value: String(aguardando),
        money: false,
        to: "/compras",
        accent: aguardando > 0 ? "blue" : "neutral",
        alert: aguardando > 0,
        small: false,
      },
      {
        icon: Package,
        label: "finalizados",
        value: String(finalizados),
        money: false,
        to: "/extrato",
        accent: "emerald",
        alert: false,
        small: false,
      },
      {
        icon: TrendingUp,
        label: "total movimentado",
        value: brl(this.extrato.totalPago()),
        money: true,
        to: "/extrato",
        accent: "neutral",
        alert: false,
        small: true,
      },
    ];
  });

  protected readonly shortcuts: ShortcutCard[] = [
    {
      icon: ShoppingBag,
      label: "minhas compras",
      desc: "pedidos em andamento",
      to: "/compras",
    },
    {
      icon: Calculator,
      label: "calculadora",
      desc: "simule o valor antes de solicitar",
      to: "/calculadora",
    },
    {
      icon: MessageCircle,
      label: "mensagens",
      desc: "fale com a sua GOM",
      to: "/mensagens",
    },
    { icon: FileText, label: "extrato", desc: "histórico e pendências", to: "/extrato" },
  ];

  constructor() {
    effect(() => {
      const ocultar = this.ocultarValores();
      try {
        localStorage.setItem(OCULTAR_VALORES_KEY, ocultar ? "1" : "0");
      } catch {
        // storage indisponível (aba anônima etc.) — só não lembra a preferência
      }
    });
  }

  /** Formata em reais, ou devolve a máscara quando os valores estão escondidos. */
  protected valor(v: number): string {
    return this.ocultarValores() ? "R$ •••••" : brl(v);
  }

  protected cardValue(card: MetricCard): string {
    return card.money && this.ocultarValores() ? "R$ •••••" : card.value;
  }

  protected descricao(s: SolicitacaoGOM): string {
    return Object.entries(s.itens)
      .filter(([, q]) => q > 0)
      .map(([k, q]) => `${q}× ${ITEM_META[k as ItemKey]?.label ?? k}`)
      .join(" · ");
  }

  protected metricIconClass(card: MetricCard): string {
    return `grid h-8 w-8 place-items-center rounded-xl bg-muted/60 ${ACCENT[card.accent].icon}`;
  }

  protected metricValueClass(card: MetricCard): string {
    return `font-bold leading-tight ${card.small ? "text-lg" : "text-2xl"}`;
  }
}
