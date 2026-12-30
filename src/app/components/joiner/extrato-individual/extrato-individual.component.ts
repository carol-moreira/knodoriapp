import { diaMes } from "@/lib/atraso";
import { Component, computed, inject } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  TIPO_DEBITO_META,
  VALOR_COMBINADO,
  brl,
  textoTotal,
  type Pendencia,
} from "@/lib/financeiro-types";
import { ExtratoService } from "@/services/extrato.service";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteChipComponent } from "@/shared/comprovante/comprovante-chip.component";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { ExtratoSectionComponent } from "./extrato-section/extrato-section.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Rota "/financeiro" da joiner: o que falta pagar, com o pagamento, e o que já foi pago. */
@Component({
  selector: "app-extrato-individual",
  imports: [
    ComprovanteChipComponent,
    IconeSolidoDirective,
    EstadoListaComponent,
    LinkPerfilComponent,
    ExtratoSectionComponent,
  ],
  templateUrl: "./extrato-individual.component.html",
  styleUrl: "./extrato-individual.component.scss",
})
export class ExtratoIndividualComponent {
  protected readonly brl = brl;
  protected readonly diaMes = diaMes;
  protected readonly VALOR_COMBINADO = VALOR_COMBINADO;

  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly dados = inject(ExtratoService);
  protected readonly extrato = this.dados.extrato;
  protected readonly TIPO = TIPO_DEBITO_META;

  protected readonly entregues = computed(
    () => this.extrato().compras.filter((c) => c.entregue).length,
  );
  /** Os que faltam pagar estão nas pendências. */
  protected readonly fretesPagos = computed(() => this.extrato().fretes.filter((f) => f.pago));

  protected readonly temPendencia = computed(() => this.extrato().pendencias.length > 0);
  protected readonly totalPendente = computed(() => textoTotal(this.extrato().pendencias));

  protected async pagar(p: Pendencia): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: "pagar pendência",
      mensagem: `${p.descricao}: faça o pix para a comunidade e anexe o comprovante.`,
      valor: p.valor,
    });
    if (r?.arquivo) await this.avisos.tentar(this.dados.pagar(p, r.arquivo), COMPROVANTE_ENVIADO);
  }

  protected fmtDate(iso: string): string {
    return new Date(iso).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
    });
  }
}
