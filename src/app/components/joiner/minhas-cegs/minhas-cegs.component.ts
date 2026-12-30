import { diaMes } from "@/lib/atraso";
import { totalDaCobranca, type CobrancaDaJoiner } from "@/lib/cobranca-ceg";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import type { Imagem } from "@/lib/imagem-types";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { progresso } from "@/lib/ceg-status";
import { Component, computed, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { rotuloOrigem } from "@/lib/origem";
import { GaleriaImagensComponent } from "@/shared/galeria-imagens/galeria-imagens.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { CEG_POST_META } from "@/lib/ceg-posts-types";
import { CegPostsService } from "@/services/ceg-posts.service";
import { ClaimsService } from "@/services/claims.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { ITEM_META, MERCARI_STATUS_META, type SolicitacaoGOM } from "@/lib/gom-types";
import {
  CEG_STATUS_META,
  brl,
  fmtDate,
  type CegGOM,
} from "../../gom/gerenciamento-cegs/cegs.model";

interface ItemDaJoiner {
  fotos?: Imagem[];
  id: string;
  descricao: string;
  valor: number;
  etapa: string;
  badge: string;
}

type MinhaCobranca = CobrancaDaJoiner & { id: string; vence?: string };

interface CegDaJoiner {
  ceg: CegGOM;
  itens: ItemDaJoiner[];
  total: number;
  /** Frete e taxas cobrados da pessoa. */
  cobrancas: MinhaCobranca[];
}

/** CEGs em que a joiner logada tem itens: seus itens, status da CEG e novidades da GOM. */
@Component({
  selector: "app-minhas-cegs",
  imports: [
    EstadoListaComponent,
    FotoItemComponent,
    GaleriaImagensComponent,
    IconeSolidoDirective,
    RouterLink,
  ],
  templateUrl: "./minhas-cegs.component.html",
  styleUrl: "./minhas-cegs.component.scss",
})
export class MinhasCegsComponent {
  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  private readonly claims = inject(ClaimsService);
  protected readonly pedidos = inject(PedidosMercariService);
  protected readonly posts = inject(CegPostsService);
  protected readonly CEG_STATUS_META = CEG_STATUS_META;
  protected readonly POST_META = CEG_POST_META;
  protected readonly progresso = progresso;
  protected readonly brl = brl;
  protected readonly diaMes = diaMes;
  protected readonly totalCobrado = totalDaCobranca;
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly rotuloOrigem = rotuloOrigem;
  protected readonly fmtDate = fmtDate;

  private readonly meusPedidos = computed(() => {
    const userId = this.auth.user()?.id;
    return userId ? this.pedidos.solicitacoes().filter((s) => s.joinerId === userId) : [];
  });

  protected readonly minhasCegs = computed<CegDaJoiner[]>(() => {
    const userId = this.auth.user()?.id ?? "";
    const porCeg = new Map<string, ItemDaJoiner[]>();
    const add = (cegId: string, item: ItemDaJoiner) =>
      porCeg.set(cegId, [...(porCeg.get(cegId) ?? []), item]);
    for (const s of this.meusPedidos()) {
      if (!s.cegId) continue;
      const { label, badge } = MERCARI_STATUS_META[s.status];
      const descricao = this.resumoItens(s);
      add(s.cegId, { id: s.id, descricao, valor: s.valorBrl, etapa: label, badge });
    }
    for (const c of this.claims.meusClaims()) {
      const item = this.claims.itensDa(c.cegId).find((i) => i.id === c.itemId);
      if (c.status !== "CONFIRMADO" || !item) continue;
      const pago = item.pagamento === "PAGO";
      add(c.cegId, {
        id: item.id,
        descricao: `#${item.codigo} ${item.nome}`,
        fotos: item.fotos,
        valor: item.valor,
        etapa: pago ? "pago" : "aguardando pagamento",
        badge: pago
          ? "bg-lime-50 text-lime-700 ring-1 ring-lime-200"
          : "bg-amber-50 text-amber-700 ring-1 ring-amber-200",
      });
    }
    return [...porCeg]
      .map(([cegId, itens]): CegDaJoiner | null => {
        const ceg = this.cegs.porId(cegId);
        return ceg && !ceg.avulsos
          ? {
              ceg,
              itens,
              total: itens.reduce((t, s) => t + s.valor, 0),
              cobrancas: ceg.cobrancas.flatMap((c) =>
                c.joiners
                  .filter((j) => j.joinerId === userId)
                  .map((j) => ({ ...j, id: c.id, vence: c.vence })),
              ),
            }
          : null;
      })
      .filter((c): c is CegDaJoiner => c !== null)
      .sort(
        (a, b) => Number(a.ceg.status === "FINALIZADA") - Number(b.ceg.status === "FINALIZADA"),
      );
  });

  protected async pagar(ceg: CegGOM, c: MinhaCobranca): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `frete e taxas da ${ceg.nome}`,
      mensagem: "faça o pix para a comunidade e anexe o comprovante. a equipe confere e confirma.",
      valor: totalDaCobranca(c),
    });
    if (r?.arquivo) {
      await this.avisos.tentar(this.cegs.pagarCobranca(c.id, r.arquivo), COMPROVANTE_ENVIADO);
    }
  }

  /** Pedidos que ainda não entraram em nenhuma CEG (compra não confirmada). */
  protected readonly semCeg = computed(() => this.meusPedidos().filter((s) => !s.cegId).length);

  private resumoItens(s: SolicitacaoGOM): string {
    return Object.entries(s.itens)
      .filter(([, q]) => q > 0)
      .map(([k, q]) => `${q}× ${ITEM_META[k as keyof typeof ITEM_META]?.label ?? k}`)
      .join(", ");
  }

  protected readonly contarFeitas = (etapas: ReturnType<typeof progresso>) =>
    etapas.filter((e) => e.feita).length;

  protected fmtDataHora(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
