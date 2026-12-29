import { Component, computed, inject, linkedSignal, signal } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { ITEM_META, type ConfigTaxasGOM, type ItemKey } from "@/lib/gom-types";
import { ApiService } from "@/services/api.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { NumberValueDirective } from "@/shared/number-value.directive";
import { inputValue } from "@/shared/dom";

// ---------------------------------------------------------------------------
// Fórmula de conversão (espelhada do SimuladorCotacao)
// BRL = ((JPY + acrescimoBaseJpy) * fatorIdrJpy * taxaIdrBrl) * (1 + spreadWise/100) + markup
// Um set (minimoParaSet, enviado pelo servidor) paga o markup do tipo uma vez só.
// ---------------------------------------------------------------------------

function calcularValorBrl(
  valorJpy: number,
  config: ConfigTaxasGOM,
  itens: Partial<Record<ItemKey, number>> = {},
  minimoParaSet: Partial<Record<ItemKey, number>> = {},
): number {
  const base = (valorJpy + config.acrescimoBaseJpy) * config.fatorIdrJpy * config.taxaIdrBrl;
  const comSpread = base * (1 + config.spreadWise / 100);
  const markupTotal = (Object.entries(itens) as [ItemKey, number][]).reduce(
    (sum, [k, q]) =>
      sum + (config.markupItens[k] ?? 0) * (q >= (minimoParaSet[k] ?? Infinity) ? 1 : q),
    0,
  );
  return comSpread + markupTotal;
}

const ZERADAS: ConfigTaxasGOM = {
  spreadWise: 0,
  taxaIdrBrl: 0,
  fatorIdrJpy: 0,
  acrescimoBaseJpy: 0,
  markupItens: Object.fromEntries(
    Object.keys(ITEM_META).map((k) => [k, 0]),
  ) as ConfigTaxasGOM["markupItens"],
};

type NumericField = Exclude<keyof ConfigTaxasGOM, "markupItens">;

interface NumberFieldDef {
  key: NumericField;
  label: string;
  hint?: string;
  min?: number;
  max?: number;
  step?: number;
  decimalPlaces: number;
}

const CAMBIO_FIELDS: NumberFieldDef[] = [
  {
    key: "spreadWise",
    label: "spread wise (%)",
    hint: "percentual cobrado sobre a taxa wise",
    min: 0,
    max: 20,
    step: 0.1,
    decimalPlaces: 2,
  },
  {
    key: "taxaIdrBrl",
    label: "taxa IDR → BRL",
    hint: "ex: 0.000286",
    min: 0,
    step: 0.000001,
    decimalPlaces: 6,
  },
  {
    key: "fatorIdrJpy",
    label: "fator JPY → IDR",
    hint: "ex: 123",
    min: 1,
    step: 1,
    decimalPlaces: 2,
  },
  {
    key: "acrescimoBaseJpy",
    label: "acréscimo base (JPY)",
    hint: "taxa fixa adicionada ao JPY antes da conversão",
    min: 0,
    step: 50,
    decimalPlaces: 2,
  },
];

@Component({
  selector: "app-painel-taxas",
  imports: [IconeSolidoDirective, EstadoListaComponent, NumberValueDirective],
  templateUrl: "./painel-taxas.component.html",
  styleUrl: "./painel-taxas.component.scss",
})
export class PainelTaxasComponent {
  private readonly api = inject(ApiService);
  private readonly avisos = inject(AvisosService);

  /** Taxas salvas e as padrão, para "restaurar". Só a equipe da comunidade recebe. */
  protected readonly taxas = this.api.recurso(
    "/api/comunidade/taxas",
    {
      config: ZERADAS,
      padrao: ZERADAS,
      minimoParaSet: {} as Partial<Record<ItemKey, number>>,
    },
    { roles: ["GOM"] },
  );
  protected readonly cambioFields = CAMBIO_FIELDS;
  protected readonly itemKeys = Object.keys(ITEM_META) as ItemKey[];
  protected readonly ITEM_META = ITEM_META;

  /** Estado editável do formulário (inicia com o que está salvo). */
  protected readonly form = linkedSignal<ConfigTaxasGOM>(() => this.taxas.valor().config);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);

  protected readonly preview = computed(() =>
    calcularValorBrl(3000, this.form(), { photocard: 1 }, this.taxas.valor().minimoParaSet),
  );

  protected brl(v: number): string {
    return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  protected onFieldInput(key: NumericField, e: Event): void {
    this.updateField(key, parseFloat(inputValue(e)) || 0);
  }

  protected onFieldBlur(field: NumberFieldDef, e: Event): void {
    this.updateField(
      field.key,
      parseFloat(parseFloat(inputValue(e)).toFixed(field.decimalPlaces)) || 0,
    );
  }

  protected onMarkupInput(key: ItemKey, e: Event): void {
    this.saved.set(false);
    const value = parseFloat(inputValue(e)) || 0;
    this.form.update((prev) => ({
      ...prev,
      markupItens: { ...prev.markupItens, [key]: value },
    }));
  }

  private updateField(key: NumericField, value: number): void {
    this.saved.set(false);
    this.form.update((prev) => ({ ...prev, [key]: value }));
  }

  protected async handleSave(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    const ok = await this.avisos.tentar(
      this.api.put("/api/comunidade/taxas", this.form(), [this.taxas]),
    );
    this.saving.set(false);
    if (!ok) return;
    this.saved.set(true);
    setTimeout(() => this.saved.set(false), 3000);
  }

  protected handleReset(): void {
    this.form.set(this.taxas.valor().padrao);
    this.saved.set(false);
  }
}
