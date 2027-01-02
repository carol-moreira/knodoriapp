import type { JoinerACobrar, ValoresPorTipo } from "@/lib/cobranca-ceg";
import { Injectable, computed, inject } from "@angular/core";
import type { CegGOM, PagamentoJoiner } from "@/components/gom/gerenciamento-cegs/cegs.model";
import type { Origem, Pais } from "@/lib/origem";
import type { ItemKey } from "@/lib/gom-types";
import { ApiService } from "./api.service";

/** A moeda não vai: o servidor a tira da origem. */
type DadosCeg = Pick<CegGOM, "nome" | "prazo" | "status"> & {
  origem: Origem;
  pais?: Pais;
  tags?: string[];
};

/** CEG nova com os itens e, se houver, a agenda dos claims. */
export interface NovaCeg extends DadosCeg {
  itens: { codigo: string; nome: string; valor: number; categoria?: ItemKey; tags?: string[] }[];
  agenda?: { abreEm: string; fechaEm?: string; avisoMinutos: number };
}

/** CEGs que a conta logada pode ver — inclui as caixas mercari (tipo CAIXA_MERCARI). */
@Injectable({ providedIn: "root" })
export class CegsService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<CegGOM[]>("/api/cegs", [], { roles: ["GOM", "JOINER"] });
  /** Todas, com a interna dos itens avulsos de cada comunidade. */
  readonly todas = this.recurso.valor;
  readonly cegs = computed(() => this.todas().filter((c) => !c.avulsos));

  /** Quanto cada joiner deve e já pagou, por CEG. */
  readonly recursoPagamentos = this.api.recurso<Record<string, PagamentoJoiner[]>>(
    "/api/ceg-pagamentos",
    {},
    { roles: ["GOM"] },
  );
  readonly pagamentos = this.recursoPagamentos.valor;

  readonly caixasMercari = computed(() => this.cegs().filter((c) => c.tipo === "CAIXA_MERCARI"));

  /** Caixas que ainda recebem pedidos. */
  readonly caixasAbertas = computed(() =>
    this.caixasMercari().filter((c) => c.status === "ABERTA"),
  );

  porId(id: string): CegGOM | undefined {
    return this.todas().find((c) => c.id === id);
  }

  /** CEG pelo código legível ("CEG-004"), sem diferenciar maiúsculas. */
  porCodigo(codigo: string): CegGOM | undefined {
    const alvo = codigo.trim().toLowerCase();
    return this.cegs().find((c) => c.codigo.toLowerCase() === alvo);
  }

  /** Cria a CEG, os itens e a agenda de uma vez. Devolve o id. */
  /** `itens`: ids no banco, na ordem enviada. */
  criar(nova: NovaCeg): Promise<{ id: string; itens: string[] }> {
    return this.api.post("/api/cegs", nova);
  }

  /** Edição pela equipe. Mudança de status avisa as joiners da CEG (no servidor). */
  editar(id: string, patch: Partial<DadosCeg>): Promise<void> {
    return this.api.patch(`/api/cegs/${id}`, patch);
  }

  /** Exclui a CEG. Os itens voltam para o banco ou são excluídos junto. */
  excluir(id: string, itens: "BANCO" | "EXCLUIR"): Promise<void> {
    return this.api.delete(`/api/cegs/${id}?itens=${itens}`);
  }

  // ── Frete e taxas ──

  /** Quem tem itens comprados na CEG e quantos de cada tipo. */
  previaCobranca(id: string): Promise<JoinerACobrar[]> {
    return this.api.get(`/api/cegs/${id}/cobrancas/previa`);
  }

  cobrar(id: string, valores: ValoresPorTipo, vence: string): Promise<void> {
    return this.api.post(`/api/cegs/${id}/cobrancas`, { valores, vence });
  }

  /** Quanto falta pagar na CEG e de quem; `liberada` = o frete e as taxas podem ser cobrados. */
  situacaoPagamentos(ceg: CegGOM) {
    const lista = this.pagamentos()[ceg.id] ?? [];
    const devem = lista.filter((p) => p.qtdEmAberto > 0);
    const abertos = devem.reduce((t, p) => t + p.qtdEmAberto, 0);
    return {
      temCompras: lista.length > 0,
      abertos,
      quem: devem.map((p) => `${p.joinerUsername} (${p.qtdEmAberto})`).join(", "),
      liberada: !!ceg.pagamentosConfirmados && lista.length > 0 && !abertos,
    };
  }

  /** Libera a cobrança de frete e taxas. O servidor recusa enquanto faltar pagamento. */
  confirmarPagamentos(id: string): Promise<void> {
    return this.api.post(`/api/cegs/${id}/pagamentos-confirmados`);
  }

  desfazerPagamentos(id: string): Promise<void> {
    return this.api.delete(`/api/cegs/${id}/pagamentos-confirmados`);
  }

  cancelarCobranca(id: string): Promise<void> {
    return this.api.delete(`/api/ceg-cobrancas/${id}`);
  }

  /** Envia o comprovante da própria parte. Pelo lado da equipe, `conta` diz de quem ela é. */
  pagarCobranca(id: string, comprovante: File, conta?: string): Promise<void> {
    const de = conta ? `?joiner=${encodeURIComponent(conta)}` : "";
    return this.api.enviarArquivo(`/api/comprovantes/COBRANCA_CAIXA/${id}${de}`, comprovante);
  }

  /** A equipe confere, com o comprovante que já chegou ou um anexado agora. */
  async confirmarCobranca(id: string, joinerId: string, comprovante?: File): Promise<void> {
    if (comprovante) await this.pagarCobranca(id, comprovante, joinerId);
    await this.api.post(`/api/ceg-cobrancas/${id}/${joinerId}/pago`);
  }

  /** Reabre a dívida; o comprovante continua lá. */
  desfazerCobranca(id: string, joinerId: string): Promise<void> {
    return this.api.delete(`/api/ceg-cobrancas/${id}/${joinerId}/pago`);
  }

  /** Imagens da CEG inteira, vistas pela comunidade. */
  incluirImagens(id: string, imagens: File[]): Promise<void> {
    return this.api.enviarImagens(`/api/cegs/${id}/imagens`, imagens);
  }

  excluirImagem(id: string): Promise<void> {
    return this.api.delete(`/api/ceg-imagens/${id}`);
  }
}
