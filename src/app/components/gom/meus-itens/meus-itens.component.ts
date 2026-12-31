import { Component, computed, inject, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { INPUT_CLS, brl, type CegGOM } from "@/components/gom/gerenciamento-cegs/cegs.model";
import { diaMes } from "@/lib/atraso";
import { CEG_STATUS_META } from "@/lib/ceg-status";
import { aguardaConferencia, type CegItem } from "@/lib/claims-types";
import { resumoPorTipo, totalDaCobranca, type CobrancaDaJoiner } from "@/lib/cobranca-ceg";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { achou } from "@/lib/tags";
import { AuthService } from "@/services/auth.service";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { FotoItemComponent } from "@/shared/foto-item/foto-item.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { PrecoComponent } from "@/shared/preco/preco.component";

type MinhaCobranca = CobrancaDaJoiner & { id: string; vence?: string };

interface Grupo {
  ceg: CegGOM;
  itens: CegItem[];
  /** A própria parte do frete e das taxas da CEG. */
  cobrancas: MinhaCobranca[];
}

/**
 * Itens de quem é da equipe (dona ou admin) na própria comunidade, com o que falta pagar. A dona não
 * paga a si mesma: só marca a parte dela do frete e das taxas. Admin envia comprovante, como joiner.
 */
@Component({
  selector: "app-meus-itens",
  imports: [
    ComprovanteChipComponent,
    EstadoListaComponent,
    FotoItemComponent,
    IconeSolidoDirective,
    PrecoComponent,
    RouterLink,
  ],
  templateUrl: "./meus-itens.component.html",
  styleUrl: "./meus-itens.component.scss",
})
export class MeusItensComponent {
  private readonly auth = inject(AuthService);
  private readonly cegs = inject(CegsService);
  private readonly claims = inject(ClaimsService);
  private readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly confirm = inject(ConfirmService);
  protected readonly recursos = [this.cegs.recurso, this.claims.recurso];
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly brl = brl;
  protected readonly diaMes = diaMes;
  protected readonly val = inputValue;
  protected readonly resumo = resumoPorTipo;
  protected readonly totalCobrado = totalDaCobranca;
  protected readonly emConferencia = aguardaConferencia;

  protected readonly busca = signal("");
  protected readonly ehDona = computed(() => this.auth.user()?.papel === "DONA");

  private readonly todos = computed<Grupo[]>(() => {
    const eu = this.auth.user()?.id;
    return this.cegs
      .todas()
      .map((ceg) => ({
        ceg,
        itens: this.claims.itensDa(ceg.id).filter((i) => !i.abandonado && this.claims.ehMeu(i)),
        cobrancas: ceg.cobrancas.flatMap((c) =>
          c.joiners
            .filter((j) => j.joinerId === eu)
            .map((j) => ({ ...j, id: c.id, vence: c.vence })),
        ),
      }))
      .filter((g) => g.itens.length > 0 || g.cobrancas.length > 0)
      .sort(
        (a, b) => Number(a.ceg.status === "FINALIZADA") - Number(b.ceg.status === "FINALIZADA"),
      );
  });

  /** A busca filtra os itens; pelo nome da CEG, vem ela inteira. */
  protected readonly grupos = computed<Grupo[]>(() => {
    const busca = this.busca();
    if (!busca.trim()) return this.todos();
    return this.todos()
      .map((g) =>
        achou(busca, [this.nome(g.ceg), g.ceg.avulsos ? undefined : g.ceg.codigo])
          ? g
          : { ...g, itens: g.itens.filter((i) => achou(busca, [i.codigo, i.nome])), cobrancas: [] },
      )
      .filter((g) => g.itens.length > 0 || g.cobrancas.length > 0);
  });

  protected readonly resumoGeral = computed(() => {
    const itens = this.todos().flatMap((g) => g.itens);
    const cobrancas = this.todos().flatMap((g) => g.cobrancas);
    const soma = (valores: number[]) => valores.reduce((t, v) => t + Math.round(v * 100), 0) / 100;
    return {
      qtd: itens.length,
      valor: soma(itens.map((i) => i.valor)),
      itensAPagar: soma(
        itens.filter((i) => i.pagamento !== "PAGO").map((i) => i.valor + (i.atraso ?? 0)),
      ),
      freteAPagar: soma(cobrancas.filter((c) => !c.pago).map(totalDaCobranca)),
    };
  });

  /** Envio e repasse ficam no lado joiner, que admin ganha com o primeiro item. */
  protected readonly podeAbrirComoJoiner = computed(() => {
    const id = this.auth.user()?.comunidadeId;
    return this.comunidade.acessos().some((a) => a.id === id && a.como === "JOINER");
  });

  protected abrirComoJoiner(): void {
    const id = this.auth.user()?.comunidadeId;
    if (id) void this.avisos.tentar(this.auth.trocarComunidade(id, "/compras", "JOINER"));
  }

  protected nome(ceg: CegGOM): string {
    return ceg.avulsos ? "itens avulsos" : ceg.nome;
  }

  /** O servidor também recusa o que já está em um envio ou repasse. */
  protected podeDevolver(i: CegItem): boolean {
    return !i.comprovantes?.length && (this.ehDona() || i.pagamento === "PENDENTE");
  }

  protected async devolver(i: CegItem): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `devolver #${i.codigo}?`,
      mensagem: `${i.nome} deixa de ser seu e volta a ficar disponível.`,
      confirmar: "devolver",
      icone: "caution",
    });
    if (ok) await this.avisos.tentar(this.claims.devolverMeuItem(i.id));
  }

  protected async pagarItem(i: CegItem): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: `pagar #${i.codigo} ${i.nome}`,
      mensagem: "faça o pix para a comunidade e anexe o comprovante.",
      valor: i.valor + (i.atraso ?? 0),
    });
    if (r?.arquivo) {
      await this.avisos.tentar(this.claims.enviarComprovante(i.id, r.arquivo), COMPROVANTE_ENVIADO);
    }
  }

  protected async pagarCobranca(ceg: CegGOM, c: MinhaCobranca): Promise<void> {
    if (this.ehDona()) {
      await this.avisos.tentar(this.cegs.confirmarCobranca(c.id, c.joinerId));
      return;
    }
    const r = await this.comprovantes.pedir({
      titulo: `frete e taxas da ${ceg.nome}`,
      mensagem: "faça o pix para a comunidade e anexe o comprovante.",
      valor: totalDaCobranca(c),
    });
    if (r?.arquivo) {
      await this.avisos.tentar(
        this.cegs.pagarCobranca(c.id, r.arquivo, c.joinerId),
        COMPROVANTE_ENVIADO,
      );
    }
  }
}
