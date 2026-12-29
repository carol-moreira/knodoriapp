import { Injectable, computed, inject } from "@angular/core";
import type { CegGOM, Repasse } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { ApiService } from "./api.service";

type DadosCeg = Pick<CegGOM, "nome" | "loja" | "moeda" | "prazo" | "status">;

/** CEG nova com os itens e, se houver, a agenda dos claims. */
export interface NovaCeg extends DadosCeg {
  itens: { codigo: string; nome: string; valor: number }[];
  agenda?: { abreEm: string; fechaEm?: string; avisoMinutos: number };
}

/** CEGs que a conta logada pode ver — inclui as caixas mercari (tipo CAIXA_MERCARI). */
@Injectable({ providedIn: "root" })
export class CegsService {
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<CegGOM[]>("/api/cegs", [], { roles: ["GOM", "JOINER"] });
  readonly cegs = this.recurso.valor;

  /** Pagamentos registrados pela equipe, por CEG. */
  readonly recursoPagamentos = this.api.recurso<Record<string, Repasse[]>>(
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
    return this.cegs().find((c) => c.id === id);
  }

  /** CEG pelo código legível ("CEG-004"), sem diferenciar maiúsculas. */
  porCodigo(codigo: string): CegGOM | undefined {
    const alvo = codigo.trim().toLowerCase();
    return this.cegs().find((c) => c.codigo.toLowerCase() === alvo);
  }

  /** Cria a CEG, os itens e a agenda de uma vez. Devolve o id. */
  async criar(nova: NovaCeg): Promise<string> {
    return (await this.api.post<{ id: string }>("/api/cegs", nova)).id;
  }

  /** Edição pela equipe. Mudança de status avisa as joiners da CEG (no servidor). */
  editar(id: string, patch: Partial<DadosCeg>): Promise<void> {
    return this.api.patch(`/api/cegs/${id}`, patch);
  }

  registrarPagamento(id: string, valor: number, comprovante: File): Promise<void> {
    return this.api.enviarArquivo(`/api/ceg-pagamentos/${id}/registrar`, comprovante, {
      valor: String(valor),
    });
  }
}
