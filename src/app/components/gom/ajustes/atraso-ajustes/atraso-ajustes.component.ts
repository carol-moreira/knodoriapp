import { Component, computed, inject, linkedSignal, signal } from "@angular/core";
import { INPUT_CLS } from "@/components/gom/gerenciamento-cegs/cegs.model";
import {
  BASES_ATRASO,
  BASE_META,
  PRAZO_MAX,
  PRAZO_PADRAO,
  regraAtraso,
  type BaseAtraso,
} from "@/lib/atraso";
import { AtrasoService } from "@/services/atraso.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { NumberValueDirective } from "@/shared/number-value.directive";

/** Quanto a comunidade cobra por pagamento atrasado: por dia, por item ou por CEG. */
@Component({
  selector: "app-atraso-ajustes",
  imports: [AssinaturaComponent, EstadoListaComponent, IconeSolidoDirective, NumberValueDirective],
  templateUrl: "./atraso-ajustes.component.html",
  styleUrl: "./atraso-ajustes.component.scss",
})
export class AtrasoAjustesComponent {
  protected readonly atraso = inject(AtrasoService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly BASES = BASES_ATRASO;
  protected readonly META = BASE_META;
  protected readonly PRAZO_MAX = PRAZO_MAX;

  /** Muda só quando os dados mudam: recarregar não apaga o que está sendo digitado. */
  private readonly salva = computed(() => this.atraso.taxa(), {
    equal: (a, b) => a?.valor === b?.valor && a?.base === b?.base && a?.prazoDias === b?.prazoDias,
  });
  protected readonly ligada = linkedSignal(() => !!this.salva());
  protected readonly valor = linkedSignal(() => this.salva()?.valor ?? 0);
  protected readonly base = linkedSignal<BaseAtraso>(() => this.salva()?.base ?? "DIA");
  protected readonly prazo = linkedSignal(() => this.salva()?.prazoDias ?? PRAZO_PADRAO);
  protected readonly enviando = signal(false);

  private readonly dados = computed(() => ({
    valor: this.valor(),
    base: this.base(),
    prazoDias: this.prazo(),
  }));
  protected readonly regra = computed(() => regraAtraso(this.dados()));
  protected readonly erro = computed(() => {
    if (!this.ligada()) return null;
    if (this.valor() < 0.01) return "informe o valor da taxa.";
    const p = this.prazo();
    return Number.isInteger(p) && p >= 1 && p <= PRAZO_MAX
      ? null
      : `o prazo vai de 1 a ${PRAZO_MAX} dias.`;
  });

  protected async salvar(): Promise<void> {
    if (this.enviando() || this.erro()) return;
    this.enviando.set(true);
    await this.avisos.tentar(this.atraso.salvar(this.ligada() ? this.dados() : null), {
      titulo: this.ligada() ? "taxa de atraso salva" : "taxa de atraso desligada",
      icone: "bill",
    });
    this.enviando.set(false);
  }
}
