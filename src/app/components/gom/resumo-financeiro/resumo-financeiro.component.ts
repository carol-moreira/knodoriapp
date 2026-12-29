import { Component, computed, input, output } from "@angular/core";
import {
  CheckCircle2,
  CreditCard,
  PackageSearch,
  Send,
  Truck,
  Wallet,
  type LucideIconData,
} from "lucide-angular";
import type { ResumoGom } from "@/lib/financeiro-types";
import { ITEM_META, etapaMercari, type ItemKey, type SolicitacaoGOM } from "@/lib/gom-types";
import { IconDirective } from "@/shared/icon.directive";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Quantidade e valor dos pedidos mercari em cada fase do pagamento. */
function calcularPipeline(sols: SolicitacaoGOM[]) {
  const fase = (lista: SolicitacaoGOM[]) => ({
    qtd: lista.length,
    valor: lista.reduce((t, s) => t + s.valorBrl, 0),
  });
  return {
    pendente: fase(sols.filter((s) => s.status === "PENDENTE")),
    aguardandoPagamento: fase(sols.filter((s) => s.status === "AGUARDANDO_PAGAMENTO")),
    comprado: fase(sols.filter((s) => etapaMercari(s.status) >= etapaMercari("PAGO"))),
    total: sols.length,
  };
}

type Accent = "emerald" | "blue" | "primary" | "neutral";

const ACCENT_MAP: Record<Accent, { icon: string; badge: string; ring: string }> = {
  emerald: {
    icon: "text-lime-600",
    badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200",
    ring: "",
  },
  blue: { icon: "text-blue-500", badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200", ring: "" },
  primary: { icon: "text-primary", badge: "bg-primary/10 text-primary", ring: "" },
  neutral: { icon: "text-muted-foreground", badge: "bg-muted text-muted-foreground", ring: "" },
};

interface FinCard {
  icon: LucideIconData;
  label: string;
  value: string;
  sub: string;
  accent: Accent;
  alert: boolean;
}

interface PipelineRow {
  label: string;
  count: number;
  color: string;
  textColor: string;
  bgColor: string;
}

function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

@Component({
  selector: "app-resumo-financeiro",
  imports: [LinkPerfilComponent, IconDirective],
  templateUrl: "./resumo-financeiro.component.html",
  styleUrl: "./resumo-financeiro.component.scss",
})
export class ResumoFinanceiroComponent {
  readonly solicitacoes = input.required<SolicitacaoGOM[]>();
  readonly totais = input.required<ResumoGom>();
  /** Quando false, mostra o selo "Aguardando" no lugar do botão "Liberar". */
  readonly podeLiberar = input(true);
  readonly liberarPagamento = output<string>();

  protected readonly icons = { CheckCircle2, Send };
  protected readonly brl = brl;
  protected readonly fmtDate = fmtDate;

  protected readonly pipeline = computed(() => calcularPipeline(this.solicitacoes()));
  protected readonly aguardando = computed(() =>
    this.solicitacoes().filter((s) => s.status === "AGUARDANDO_PAGAMENTO"),
  );

  protected readonly cards = computed<FinCard[]>(() => {
    const t = this.totais();
    const recebido = t.recebidoItens + t.recebidoFretes;
    const aReceber = t.aReceberItens + t.aReceberFretes;
    return [
      {
        icon: Wallet,
        label: "total recebido",
        value: brl(recebido),
        sub: "itens, fretes e taxas pagos",
        accent: "emerald",
        alert: false,
      },
      {
        icon: CreditCard,
        label: "a receber",
        value: brl(aReceber),
        sub: `itens ${brl(t.aReceberItens)}`,
        accent: "blue",
        alert: aReceber > 0,
      },
      {
        icon: Truck,
        label: "fretes e taxas em aberto",
        value: brl(t.aReceberFretes),
        sub: `${brl(t.recebidoFretes)} já recebidos`,
        accent: "primary",
        alert: false,
      },
      {
        icon: PackageSearch,
        label: "CEGs abertas",
        value: String(t.cegsAbertas),
        sub: "recebendo itens",
        accent: "neutral",
        alert: false,
      },
    ];
  });

  protected readonly pipelineRows = computed<PipelineRow[]>(() => {
    const p = this.pipeline();
    return [
      {
        label: "pendentes",
        count: p.pendente.qtd,
        color: "bg-amber-400",
        textColor: "text-amber-700",
        bgColor: "bg-amber-50",
      },
      {
        label: "aguardando pagamento",
        count: p.aguardandoPagamento.qtd,
        color: "bg-blue-400",
        textColor: "text-blue-700",
        bgColor: "bg-blue-50",
      },
      {
        label: "pagos",
        count: p.comprado.qtd,
        color: "bg-lime-500",
        textColor: "text-lime-700",
        bgColor: "bg-lime-50",
      },
    ];
  });

  protected cardClass(card: FinCard): string {
    return `cozy-card flex flex-col gap-2 p-4 ${card.alert ? "border-blue-200 bg-blue-50/20" : ""}`;
  }

  protected cardIconClass(card: FinCard): string {
    return `grid h-8 w-8 place-items-center rounded-xl bg-muted/80 ${ACCENT_MAP[card.accent].icon}`;
  }

  protected pct(count: number): number {
    const total = this.pipeline().total;
    return total > 0 ? (count / total) * 100 : 0;
  }

  protected resumoItens(s: SolicitacaoGOM): string {
    return (Object.entries(s.itens) as [ItemKey, number][])
      .filter(([, q]) => q > 0)
      .map(([k, q]) => `${q}× ${ITEM_META[k]?.label ?? k}`)
      .join(" · ");
  }
}
