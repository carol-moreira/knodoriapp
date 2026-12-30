import { totalDaCobranca } from "@/lib/cobranca-ceg";
import { Component, computed, inject, signal } from "@angular/core";
import { Router } from "@angular/router";

import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { EnviosService } from "@/services/envios.service";
import { rotuloEtapa } from "@/lib/envios-types";
import type { ItemParaAvaliar } from "@/lib/feedbacks-types";
import { FeedbackModalComponent } from "../../feedbacks/feedback-modal/feedback-modal.component";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { ItemClaimCardComponent } from "./item-claim-card/item-claim-card.component";
import {
  SITUACAO_META,
  brl,
  resumoItens,
  situacaoDoClaim,
  situacaoDoPedido,
  toPedidoJoiner,
  type ItemClaimJoiner,
  type ItemRepasse,
  type OrigemCompra,
  type PedidoJoiner,
  type SituacaoCompra,
} from "./minhas-compras.model";
import { PagarItensModalComponent } from "./pagar-itens-modal/pagar-itens-modal.component";
import { PedidoCardComponent } from "./pedido-card/pedido-card.component";
import { SolicitarRepasseModalComponent } from "./solicitar-repasse-modal/solicitar-repasse-modal.component";

interface Compra {
  id: string;
  origem: OrigemCompra;
  situacao: SituacaoCompra;
  data: string;
  pedido?: PedidoJoiner;
  item?: ItemClaimJoiner;
}

const somar = (itens: ItemClaimJoiner[]) =>
  itens.reduce((t, i) => t + Math.round((i.valor + i.atraso) * 100), 0) / 100;

const ORIGENS: { value: OrigemCompra | null; label: string }[] = [
  { value: null, label: "tudo" },
  { value: "MERCARI", label: "mercari" },
  { value: "CEG", label: "CEGs" },
  { value: "AVULSO", label: "avulsos" },
];

/**
 * Rota "/compras": pedidos mercari, itens de CEG e avulsos da conta, pagos ou não. Claim ainda na
 * fila fica só em /claims.
 */
@Component({
  selector: "app-minhas-compras",
  imports: [
    EstadoListaComponent,
    FeedbackModalComponent,
    IconeSolidoDirective,
    ItemClaimCardComponent,
    PagarItensModalComponent,
    PedidoCardComponent,
    SolicitarRepasseModalComponent,
  ],
  templateUrl: "./minhas-compras.component.html",
  styleUrl: "./minhas-compras.component.scss",
})
export class MinhasComprasComponent {
  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  private readonly claims = inject(ClaimsService);
  private readonly fila = inject(PedidosMercariService);
  private readonly router = inject(Router);
  protected readonly envios = inject(EnviosService);
  protected readonly recursos = [this.fila.recurso, this.claims.recurso, this.cegs.recurso];
  protected readonly origens = ORIGENS;
  protected readonly situacoes = (Object.keys(SITUACAO_META) as SituacaoCompra[]).map((value) => ({
    value,
    label: SITUACAO_META[value].label,
  }));

  /** Pedidos da conta na fila Mercari (um repasse confirmado muda o dono). */
  private readonly pedidos = computed<PedidoJoiner[]>(() => {
    const userId = this.auth.user()?.id;
    if (!userId) return [];
    return this.fila
      .solicitacoes()
      .filter((s) => s.joinerId === userId)
      .map((s) => {
        const cobrancas = (s.cegId && this.cegs.porId(s.cegId)?.cobrancas) || [];
        return toPedidoJoiner(
          s,
          cobrancas.flatMap((c) =>
            c.joiners
              .filter((j) => j.joinerId === userId)
              .map((j) => ({
                id: c.id,
                valor: totalDaCobranca(j),
                pago: j.pago,
                comprovantes: j.comprovantes,
              })),
          ),
        );
      });
  });

  /** Claims confirmados, de CEG e avulsos. */
  private readonly itens = computed<ItemClaimJoiner[]>(() =>
    this.claims
      .meusClaims()
      .filter((c) => c.status === "CONFIRMADO")
      .flatMap((c) => {
        const item = this.claims.itensDa(c.cegId).find((i) => i.id === c.itemId);
        const ceg = this.cegs.porId(c.cegId);
        if (!item || !ceg || item.abandonado) return [];
        return {
          id: item.id,
          cegId: ceg.id,
          origem: ceg.avulsos ? "AVULSO" : "CEG",
          codigo: item.codigo,
          nome: item.nome,
          cegNome: ceg.nome,
          status: item.etapa ?? ceg.status,
          valor: item.valor,
          atraso: item.atraso ?? 0,
          data: c.decididoEm ?? c.criadoEm,
          pago: item.pagamento === "PAGO",
          comprovantes: item.comprovantes ?? [],
          fotos: item.fotos,
          avaria: item.avaria ? item.avariaNota || "fale com a equipe" : undefined,
        };
      }),
  );

  protected readonly compras = computed<Compra[]>(() =>
    [
      ...this.pedidos().map((pedido): Compra => ({
        id: pedido.id,
        origem: "MERCARI",
        situacao: situacaoDoPedido(pedido),
        data: pedido.dataSolicitacao,
        pedido,
      })),
      ...this.itens().map((item): Compra => ({
        id: item.id,
        origem: item.origem,
        situacao: situacaoDoClaim(item),
        data: item.data,
        item,
      })),
    ].sort((a, b) => b.data.localeCompare(a.data)),
  );

  protected readonly origem = signal<OrigemCompra | null>(null);
  protected readonly situacao = signal<SituacaoCompra | null>(null);

  private readonly daOrigem = computed(() => {
    const origem = this.origem();
    return this.compras().filter((c) => !origem || c.origem === origem);
  });
  protected readonly visiveis = computed(() => {
    const situacao = this.situacao();
    return this.daOrigem().filter((c) => !situacao || c.situacao === situacao);
  });

  protected contar(situacao: SituacaoCompra): number {
    return this.daOrigem().filter((c) => c.situacao === situacao).length;
  }

  protected chipClass(ativo: boolean): string {
    return `flex h-9 shrink-0 items-center gap-1.5 rounded-pill px-3.5 text-xs font-medium transition ${
      ativo
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }

  // ── Pagar vários de uma vez ──

  protected readonly brl = brl;
  protected readonly vazio: ReadonlySet<string> = new Set();
  /** Itens ganhos em claims sem pagamento nem comprovante, por CEG. */
  protected readonly gruposAPagar = computed(() => {
    const grupos = new Map<string, { id: string; nome: string; itens: ItemClaimJoiner[] }>();
    for (const i of this.itens()) {
      if (situacaoDoClaim(i) !== "A_PAGAR") continue;
      const nome = i.origem === "AVULSO" ? "itens avulsos" : i.cegNome;
      const g = grupos.get(i.cegId) ?? { id: i.cegId, nome, itens: [] };
      g.itens.push(i);
      grupos.set(i.cegId, g);
    }
    return [...grupos.values()]
      .map((g) => ({
        ...g,
        total: somar(g.itens),
        marcados: g.itens.filter((i) => this.escolhas().has(i.id)).length,
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  });
  protected readonly escolhas = signal<ReadonlySet<string>>(new Set());
  /** O que está marcado e ainda pode ser pago. */
  protected readonly escolhidos = computed(() =>
    this.gruposAPagar()
      .flatMap((g) => g.itens)
      .filter((i) => this.escolhas().has(i.id)),
  );
  protected readonly totalEscolhido = computed(() => somar(this.escolhidos()));
  /** Ids no pagamento aberto. */
  protected readonly pagando = signal<string[] | null>(null);

  protected alternarItem(id: string): void {
    this.escolhas.update((s) => {
      const novo = new Set(s);
      if (!novo.delete(id)) novo.add(id);
      return novo;
    });
  }

  /** Marca a CEG inteira; se já estiver toda marcada, desmarca. */
  protected alternarGrupo(g: { itens: ItemClaimJoiner[]; marcados: number }): void {
    const marcar = g.marcados < g.itens.length;
    this.escolhas.update((s) => {
      const novo = new Set(s);
      for (const { id } of g.itens) {
        if (marcar) novo.add(id);
        else novo.delete(id);
      }
      return novo;
    });
  }

  protected pagarEscolhidos(): void {
    this.pagando.set(this.escolhidos().map((i) => i.id));
  }

  protected readonly avaliando = signal<ItemParaAvaliar[] | null>(null);
  protected readonly repasse = signal<ItemRepasse | null>(null);

  protected avaliar(refId: string): void {
    const item = this.envios.itemEnviado(refId);
    if (item) this.avaliando.set([item]);
  }

  /** Etapa do envio nacional do pedido, se já foi pedido. */
  protected envioEtapa(pedidoId: string): string | null {
    const envio = this.envios.envioDoItem(pedidoId);
    return envio ? rotuloEtapa(envio.status) : null;
  }

  /** Envio nacional: abre a página de envios já com o pedido selecionado. */
  protected solicitarEnvio(pedido: PedidoJoiner): void {
    void this.router.navigate(["/envios"], { queryParams: { pedido: pedido.id } });
  }

  protected repassarPedido(p: PedidoJoiner): void {
    this.repasse.set({
      origem: "MERCARI",
      refId: p.id,
      descricao: resumoItens(p.itens),
      cegNome: p.cegNome,
      valor: p.valorBrl,
    });
  }

  protected repassarItem(i: ItemClaimJoiner): void {
    this.repasse.set({
      origem: "CLAIM",
      refId: i.id,
      descricao: `#${i.codigo} ${i.nome}`,
      cegNome: i.cegNome,
      valor: i.valor,
    });
  }
}
