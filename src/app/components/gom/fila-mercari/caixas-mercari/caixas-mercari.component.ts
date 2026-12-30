import { CobrarCegModalComponent } from "../../gerenciamento-cegs/cobrar-ceg-modal/cobrar-ceg-modal.component";
import { Component, computed, inject, signal } from "@angular/core";

import type { Sucesso } from "@/lib/sucesso";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

import { CegsService } from "@/services/cegs.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { CEG_STATUS_META, brl, type CegGOM } from "../../gerenciamento-cegs/cegs.model";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";

/** Etapas da caixa, derivadas do status da CEG + cobrança. */
const ETAPAS_CAIXA = [
  "aberta",
  "fechada",
  "frete cobrado",
  "chegou na comunidade",
  "envio liberado",
];

type Acao = "fechar" | "chegou" | "liberar";

const SUCESSO_CAIXA: Record<Acao, Sucesso> = {
  fechar: {
    titulo: "caixa fechada",
    mensagem: "os avisos já foram enviados para joiners.",
    icone: "box",
  },
  chegou: {
    titulo: "chegou no Brasil",
    mensagem: "os avisos já foram enviados para joiners.",
    icone: "airplane",
  },
  liberar: {
    titulo: "envio liberado",
    mensagem: "joiners já podem pedir o envio.",
    icone: "transporter",
  },
};

@Component({
  selector: "app-caixas-mercari",
  imports: [IconeSolidoDirective, CobrarCegModalComponent, AssinaturaComponent],
  templateUrl: "./caixas-mercari.component.html",
  styleUrl: "./caixas-mercari.component.scss",
})
export class CaixasMercariComponent {
  private readonly cegsService = inject(CegsService);
  protected readonly pedidos = inject(PedidosMercariService);
  private readonly avisos = inject(AvisosService);
  protected readonly CEG_STATUS_META = CEG_STATUS_META;
  protected readonly etapas = ETAPAS_CAIXA;
  protected readonly brl = brl;

  /** Caixas em andamento primeiro; finalizadas por último. */
  protected readonly caixas = computed(() =>
    [...this.cegsService.caixasMercari()].sort(
      (a, b) => Number(a.status === "FINALIZADA") - Number(b.status === "FINALIZADA"),
    ),
  );

  protected readonly confirmando = signal<{ cegId: string; acao: Acao } | null>(null);
  protected readonly enviando = signal(false);
  protected readonly cobrando = signal<CegGOM | null>(null);

  protected etapaAtual(c: CegGOM): number {
    switch (c.status) {
      case "ABERTA":
        return 0;
      case "TRANSITO_BR":
        return c.cobrancas.length ? 2 : 1;
      case "CHEGOU_BR":
        return 3;
      case "FINALIZADA":
        return 4;
      default:
        return 0;
    }
  }

  protected totalCaixa(cegId: string): number {
    return this.pedidos.pedidosDaCaixa(cegId).reduce((t, s) => t + s.valorBrl, 0);
  }

  protected pedirConfirmacao(cegId: string, acao: Acao): void {
    this.confirmando.set({ cegId, acao });
  }

  protected estaConfirmando(cegId: string, acao: Acao): boolean {
    const c = this.confirmando();
    return c?.cegId === cegId && c.acao === acao;
  }

  protected async executar(cegId: string, acao: Acao): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    const acoes = {
      fechar: () => this.pedidos.fecharCaixa(cegId),
      chegou: () => this.pedidos.caixaChegou(cegId),
      liberar: () => this.pedidos.liberarEnvio(cegId),
    };
    await this.avisos.tentar(acoes[acao](), SUCESSO_CAIXA[acao]);
    this.enviando.set(false);
    this.confirmando.set(null);
  }

  protected totalCobrado(c: CegGOM): number {
    return c.cobrancas.flatMap((b) => b.joiners).reduce((t, j) => t + j.frete + j.taxa, 0);
  }
}
