import { Injectable, computed, inject } from "@angular/core";
import type { CegGOM, Repasse } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { proximoCodigo } from "@/lib/banco-itens-types";
import { ApiService } from "./api.service";
import { AssinaturaService } from "./assinatura.service";
import { ComunidadeService } from "./comunidade.service";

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
  private readonly assinatura = inject(AssinaturaService);
  private readonly comunidade = inject(ComunidadeService);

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

  /** 🔌 ajuste local, usado pelas caixas mercari até a etapa delas. */
  atualizar(id: string, patch: Partial<CegGOM>): void {
    this.recurso.ajustar((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }

  /** 🔌 Abre a próxima caixa mercari ("caixa mercari N"). */
  novaCaixaMercari(): CegGOM {
    const n = this.caixasMercari().length + 1;
    const prazo = new Date();
    prazo.setDate(prazo.getDate() + 30);
    const codigo = proximoCodigo(
      "CEG",
      this.cegs().map((c) => c.codigo),
      3,
    );
    const caixa: CegGOM = {
      id: `ceg_cx${Date.now()}`,
      codigo,
      comunidadeId: this.comunidade.comunidade().id,
      nome: `caixa mercari ${n}`,
      loja: "Mercari",
      prazo: prazo.toISOString().slice(0, 10),
      status: "ABERTA",
      qtdJoiners: 0,
      qtdItens: 0,
      moeda: "JPY",
      tipo: "CAIXA_MERCARI",
      atualizadoPor: this.assinatura.assinar("CEG", `criou a caixa ${codigo}`),
    };
    this.recurso.ajustar((prev) => [caixa, ...prev]);
    return caixa;
  }
}
