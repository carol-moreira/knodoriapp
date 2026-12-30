import { Injectable, computed, inject } from "@angular/core";
import { somaDebitos } from "@/lib/financeiro-types";
import type { Extrato, PagamentoJunto, Pendencia } from "@/lib/financeiro-types";
import { ApiService } from "./api.service";

/** Financeiro da joiner logada: compras pagas, pendências e fretes. */
@Injectable({ providedIn: "root" })
export class ExtratoService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<Extrato>(
    "/api/extrato",
    { compras: [], pendencias: [], fretes: [] },
    { roles: ["JOINER"] },
  );
  readonly extrato = this.recurso.valor;

  /** Tudo o que ela já pagou: compras + fretes e taxas. */
  readonly totalPago = computed(() => {
    const { compras, fretes } = this.extrato();
    return (
      compras.reduce((t, c) => t + c.valor, 0) +
      fretes.reduce((t, f) => t + (f.pago ? (f.valor ?? 0) : 0), 0)
    );
  });

  /** Sem o frete nacional, que não tem valor no app. */
  readonly totalPendente = computed(() => somaDebitos(this.extrato().pendencias));

  /** Anexa o comprovante; a pendência só sai da lista quando a equipe conferir. */
  pagar({ pagar }: Pendencia, comprovante: File): Promise<void> {
    return this.api.enviarArquivo(
      `/api/comprovantes/${pagar.contexto}/${encodeURIComponent(pagar.refId)}`,
      comprovante,
    );
  }

  /** Total, código Pix e parcelas de vários itens ganhos em claims. Não grava nada. */
  calcularPagamento(itens: string[]): Promise<PagamentoJunto> {
    return this.api.post("/api/pagamentos", { itens }, []);
  }

  /** Um comprovante para todos os itens. */
  enviarComprovanteDosItens(itens: string[], comprovante: File): Promise<void> {
    return this.api.enviarArquivo("/api/pagamentos/comprovante", comprovante, {
      itens: JSON.stringify(itens),
    });
  }
}
