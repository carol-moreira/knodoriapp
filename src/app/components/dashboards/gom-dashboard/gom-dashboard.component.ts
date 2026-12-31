import { Component, computed, inject, signal } from "@angular/core";
import { SUCESSO_PEDIDO } from "@/lib/sucesso";
import { rotuloOrigem } from "@/lib/origem";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { textoTotal } from "@/lib/financeiro-types";
import { etapaMercari } from "@/lib/gom-types";
import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { CobrancasService } from "@/services/cobrancas.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { RepassesService } from "@/services/repasses.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { CEG_STATUS_META } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { DashboardSectionComponent } from "./dashboard-section/dashboard-section.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

interface PipelineRow {
  label: string;
  count: number;
  color: string;
  textColor: string;
  alert: boolean;
}

@Component({
  selector: "app-gom-dashboard",
  imports: [IconeSolidoDirective, LinkPerfilComponent, DashboardSectionComponent],
  templateUrl: "./gom-dashboard.component.html",
  styleUrl: "./gom-dashboard.component.scss",
})
export class GomDashboardComponent {
  protected readonly auth = inject(AuthService);
  protected readonly rotuloOrigem = rotuloOrigem;
  private readonly cegsService = inject(CegsService);
  protected readonly cegs = computed(() =>
    this.cegsService.cegs().filter((c) => c.status !== "FINALIZADA"),
  );
  protected readonly CEG_STATUS_META = CEG_STATUS_META;

  private readonly pedidos = inject(PedidosMercariService);
  protected readonly solicitacoes = this.pedidos.solicitacoes;
  private readonly avisos = inject(AvisosService);

  // Derivados do estado vivo — atualizam quando statuses mudam
  protected readonly pipeline = computed(() => {
    const sols = this.solicitacoes();
    return {
      pendente: sols.filter((s) => s.status === "PENDENTE").length,
      aguardandoPagamento: sols.filter((s) => s.status === "AGUARDANDO_PAGAMENTO").length,
      comprado: sols.filter((s) => etapaMercari(s.status) >= etapaMercari("PAGO")).length,
      total: sols.length,
    };
  });

  protected readonly pipelineRows = computed<PipelineRow[]>(() => {
    const p = this.pipeline();
    return [
      {
        label: "pendentes",
        count: p.pendente,
        color: "bg-amber-400",
        textColor: "text-amber-700",
        alert: false,
      },
      {
        label: "aguardando pagamento",
        count: p.aguardandoPagamento,
        color: "bg-blue-500",
        textColor: "text-blue-700",
        alert: p.aguardandoPagamento > 0,
      },
      {
        label: "pagos",
        count: p.comprado,
        color: "bg-lime-500",
        textColor: "text-lime-700",
        alert: false,
      },
    ];
  });

  protected readonly pagamentosALiberar = computed(() =>
    this.solicitacoes().filter((s) => s.status === "AGUARDANDO_PAGAMENTO"),
  );

  // Pagamentos pendentes: o que cada joiner deve, com quem está em atraso primeiro
  private readonly comunidade = inject(ComunidadeService);
  private readonly cobrancas = inject(CobrancasService);
  protected readonly textoTotal = textoTotal;
  protected readonly pagamentosPendentes = computed(() =>
    this.cobrancas
      .devedores()
      .map((d) => ({
        ...d,
        inadimplente: this.comunidade.joiner(d.joinerId)?.statusConta === "INADIMPLENTE",
      }))
      .sort((a, b) => Number(b.inadimplente) - Number(a.inadimplente)),
  );
  protected readonly algumInadimplente = computed(() =>
    this.pagamentosPendentes().some((d) => d.inadimplente),
  );

  // Repasses pendentes: itens que joiners pediram para passar a outra pessoa
  protected readonly repassesPendentes = inject(RepassesService).pendentes;

  protected async handleConfirmarPagamento(id: string): Promise<void> {
    const s = this.solicitacoes().find((x) => x.id === id);
    const r = s && (await this.pedidos.conferirPagamento(s));
    if (r)
      await this.avisos.tentar(
        this.pedidos.alterarStatus(id, "PAGO", r.arquivo),
        SUCESSO_PEDIDO.PAGO,
      );
  }

  protected pct(count: number): number {
    const total = this.pipeline().total;
    return total > 0 ? (count / total) * 100 : 0;
  }

  protected brl(v: number): string {
    return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  protected fmtDate(iso: string): string {
    if (!iso) return "sem prazo";
    // Data sem hora é lida como meia-noite UTC (o dia anterior no Brasil): força o horário local
    const data = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
  }
}
