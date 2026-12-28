import { Injectable, inject } from "@angular/core";
import { etapaMercari, type MercariStatus, type SolicitacaoGOM } from "@/lib/gom-types";
import {
  ComprovanteService,
  type RespostaComprovante,
} from "@/shared/comprovante/comprovante.service";
import { ApiService } from "./api.service";

/** Pedido enviado pela calculadora. O preço em reais é calculado pelo servidor. */
export interface NovoPedido {
  linkMercari: string;
  valorJpy: number;
  itens: Record<string, number>;
  formaPagamento: "pix" | "cartao";
  parcelas: number;
  /** Só para quem participa de mais de uma comunidade. */
  comunidadeId?: string;
}

/**
 * Pedidos Mercari (GOM: os da comunidade; joiner: os dela) e o ciclo das caixas mercari:
 * fila → pagamento → pedido feito → compra confirmada (proof + caixa) → warehouse
 * → caixa fechada → fretes/taxas cobrados → caixa chegou → envio nacional liberado.
 * As regras de cada etapa e os avisos ficam no servidor (server/pedidos.ts).
 */
@Injectable({ providedIn: "root" })
export class PedidosMercariService {
  private readonly api = inject(ApiService);
  private readonly comprovantes = inject(ComprovanteService);

  readonly recurso = this.api.recurso<SolicitacaoGOM[]>("/api/pedidos", [], {
    roles: ["GOM", "JOINER"],
  });
  readonly solicitacoes = this.recurso.valor;

  pedidosDaCaixa(cegId: string): SolicitacaoGOM[] {
    return this.solicitacoes().filter((s) => s.cegId === cegId);
  }

  joinersDaCaixa(cegId: string): string[] {
    return [...new Set(this.pedidosDaCaixa(cegId).map((s) => s.joinerId))];
  }

  /** Pedidos da caixa que ainda não chegaram na warehouse (impedem o fechamento). */
  faltandoWarehouse(cegId: string): number {
    return this.pedidosDaCaixa(cegId).filter((s) => s.status !== "NA_WAREHOUSE").length;
  }

  // ── Joiner ───────────────────────────────────────────────────────────────

  criar(novo: NovoPedido): Promise<{ id: string; valorBrl: number }> {
    return this.api.post("/api/pedidos", novo);
  }

  enviarComprovante(id: string, arquivo: File): Promise<void> {
    return this.api.enviarArquivo(`/api/comprovantes/PEDIDO_MERCARI/${id}`, arquivo);
  }

  enviarComprovanteCaixa(cegId: string, arquivo: File): Promise<void> {
    return this.api.enviarArquivo(`/api/comprovantes/COBRANCA_CAIXA/${cegId}`, arquivo);
  }

  // ── GOM ──────────────────────────────────────────────────────────────────

  /** O pedido passa de "aguard. pgto" para "pago" (ou além) com esta mudança. */
  cruzaPagamento(atual: MercariStatus, novo: MercariStatus): boolean {
    return etapaMercari(atual) < etapaMercari("PAGO") && etapaMercari(novo) >= etapaMercari("PAGO");
  }

  /** Confere o comprovante da joiner ou pede um à GOM. null = ela desistiu. */
  conferirPagamento(s: SolicitacaoGOM): Promise<RespostaComprovante | null> {
    return this.comprovantes.pedir({
      titulo: `pagamento de ${s.joinerUsername}`,
      mensagem: s.comprovantes?.length
        ? "confira o comprovante que a joiner enviou antes de marcar como pago."
        : "anexe o comprovante do pagamento que você recebeu.",
      valor: s.valorBrl,
      existentes: s.comprovantes,
      confirmar: "confirmar pagamento",
    });
  }

  /** Muda a etapa. "compra confirmada" passa por `confirmarCompra`. */
  async alterarStatus(id: string, status: MercariStatus, comprovante?: File): Promise<void> {
    if (comprovante) await this.enviarComprovante(id, comprovante);
    await this.api.post(`/api/pedidos/${id}/status`, { status });
  }

  /** Confirma a compra com os proofs e coloca o pedido na caixa ("NOVA" abre a próxima). */
  async confirmarCompra(
    id: string,
    proofs: File[],
    cegId: string | "NOVA",
    comprovante?: File,
  ): Promise<void> {
    if (comprovante) await this.enviarComprovante(id, comprovante);
    await this.api.enviarArquivo(`/api/pedidos/${id}/confirmar-compra`, proofs, { cegId });
  }

  fecharCaixa(cegId: string): Promise<void> {
    return this.api.post(`/api/caixas/${cegId}/fechar`);
  }

  /** Frete rateado igualmente entre as joiners da caixa + taxa fixa por joiner. */
  cobrarFreteTaxas(cegId: string, freteTotal: number, taxaPorJoiner: number): Promise<void> {
    return this.api.post(`/api/caixas/${cegId}/cobranca`, { freteTotal, taxaPorJoiner });
  }

  /** GOM confere o frete + taxas de uma joiner (com o comprovante dela ou um anexado agora). */
  async confirmarPagamentoCaixa(
    cegId: string,
    joinerId: string,
    comprovante?: File,
  ): Promise<void> {
    if (comprovante) {
      await this.api.enviarArquivo(
        `/api/comprovantes/COBRANCA_CAIXA/${cegId}?joiner=${encodeURIComponent(joinerId)}`,
        comprovante,
      );
    }
    await this.api.post(`/api/caixas/${cegId}/cobranca/${joinerId}/pago`);
  }

  caixaChegou(cegId: string): Promise<void> {
    return this.api.post(`/api/caixas/${cegId}/chegou`);
  }

  liberarEnvio(cegId: string): Promise<void> {
    return this.api.post(`/api/caixas/${cegId}/liberar-envio`);
  }

  /** 🔌 ajuste local, até os envios saírem da memória. */
  registrarRastreio(ids: string[], rastreio: string): void {
    this.recurso.ajustar((prev) => prev.map((s) => (ids.includes(s.id) ? { ...s, rastreio } : s)));
  }
}
