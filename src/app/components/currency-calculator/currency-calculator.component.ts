// =====================================================================
// COMPONENTE B) Formulário de Solicitação do Joiner — JPY → BRL
// =====================================================================
import { Component, computed, effect, inject, signal } from "@angular/core";
import {
  AlertCircle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  CreditCard,
  Link2,
  Minus,
  Plus,
  ShoppingBag,
} from "lucide-angular";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { AuthService } from "@/services/auth.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { PedidosMercariService } from "@/services/pedidos-mercari.service";
import { PricingService } from "@/services/pricing.service";
import { erroDe } from "@/services/api.service";
import { centsToDisplay, type InstallmentOption, type PricingResult } from "@/lib/pricing";

/** Opções do anúncio. O preço de cada uma fica só no servidor. */
const ITENS = {
  photocard: "photocard",
  postcard: "postcard",
  adesivo: "adesivo (cartela)",
  pequeno: "item peq. (outros merchs)",
  pelucia_pequena: "pelúcia pequena",
  album: "álbum",
  grande: "item grande (> 15cm)",
};

type ItemChave = keyof typeof ITENS;

const PARCELAS_OPCOES = [1, 2, 3, 4, 5, 6, 7];
const LINK_MERCARI = /^https:\/\/([\w-]+\.)*mercari\.(com|jp)\//;

const QUANTIDADES_ZERADAS: Record<ItemChave, number> = {
  photocard: 0,
  postcard: 0,
  adesivo: 0,
  pequeno: 0,
  pelucia_pequena: 0,
  album: 0,
  grande: 0,
};

@Component({
  selector: "app-currency-calculator",
  imports: [IconDirective],
  templateUrl: "./currency-calculator.component.html",
  styleUrl: "./currency-calculator.component.scss",
})
export class CurrencyCalculatorComponent {
  protected readonly icons = {
    AlertCircle,
    ArrowRight,
    Calculator,
    CheckCircle2,
    CreditCard,
    Link2,
    Minus,
    Plus,
    ShoppingBag,
  };
  protected readonly itemEntries = Object.entries(ITENS) as [ItemChave, string][];
  protected readonly parcelasOpcoes = PARCELAS_OPCOES;
  protected readonly centsToDisplay = centsToDisplay;
  protected readonly val = inputValue;

  private readonly auth = inject(AuthService);
  private readonly fila = inject(PedidosMercariService);
  private readonly pricing = inject(PricingService);
  private readonly comunidade = inject(ComunidadeService);

  protected readonly valorJpy = signal("");
  protected readonly linkMercari = signal("");
  protected readonly quantidades = signal<Record<ItemChave, number>>({ ...QUANTIDADES_ZERADAS });
  protected readonly formaPagamento = signal<"pix" | "cartao">("pix");
  protected readonly parcelas = signal(1);
  protected readonly enviado = signal(false);

  protected readonly erro = signal("");
  protected readonly carregando = signal(false);
  private readonly resultado = signal<PricingResult | null>(null);

  /** Só a joiner envia pedido; os outros roles usam a página para simular. */
  protected readonly podePedir = computed(() => this.auth.user()?.role === "JOINER");
  protected readonly comunidades = this.comunidade.minhas;
  /** Escolha da joiner que participa de mais de uma comunidade. */
  private readonly comunidadeEscolhida = signal("");
  protected readonly comunidadeId = computed(
    () => this.comunidadeEscolhida() || (this.comunidades()[0]?.id ?? ""),
  );

  /** Valor final da forma de pagamento escolhida, calculado pelo servidor. */
  protected readonly opcao = computed<InstallmentOption | null>(
    () =>
      this.resultado()?.installments.find(
        (o) => o.formaPagamento === this.formaPagamento() && o.parcelas === this.parcelas(),
      ) ?? null,
  );
  protected readonly simulado = computed(() => !!this.opcao());

  constructor() {
    // Qualquer mudança que mexe no preço invalida a simulação
    effect(() => {
      this.valorJpy();
      this.quantidades();
      this.comunidadeId();
      this.resultado.set(null);
      this.erro.set("");
    });
  }

  protected onComunidade(e: Event): void {
    this.comunidadeEscolhida.set(inputValue(e));
  }

  // Manipulador para adicionar/remover itens do pedido
  protected handleQuantidade(chave: ItemChave, delta: number): void {
    this.quantidades.update((prev) => ({
      ...prev,
      [chave]: Math.min(99, Math.max(0, prev[chave] + delta)),
    }));
  }

  protected onValorInput(e: Event): void {
    this.valorJpy.set(inputValue(e));
  }

  protected selecionarPix(): void {
    this.formaPagamento.set("pix");
    this.parcelas.set(1);
  }

  protected selecionarCartao(): void {
    this.formaPagamento.set("cartao");
  }

  protected onParcelasChange(e: Event): void {
    this.parcelas.set(Number(inputValue(e)));
  }

  protected formaClass(forma: "pix" | "cartao"): string {
    return `p-4 rounded-xl border text-sm font-semibold transition text-center ${
      this.formaPagamento() === forma
        ? "bg-primary text-primary-foreground border-primary"
        : "bg-card border-border hover:bg-muted"
    }`;
  }

  protected itemRowClass(chave: ItemChave, index: number): string {
    const isLast = index === this.itemEntries.length - 1;
    return `flex items-center justify-between p-4 transition-colors ${
      !isLast ? "border-b border-border/50" : ""
    } ${this.quantidades()[chave] > 0 ? "bg-primary/5" : ""}`;
  }

  protected itemLabelClass(chave: ItemChave): string {
    return `text-sm font-semibold transition-colors ${
      this.quantidades()[chave] > 0 ? "text-primary" : "text-foreground"
    }`;
  }

  protected submitClass(): string {
    return `w-full inline-flex items-center justify-center gap-2 rounded-2xl py-4 text-sm font-bold text-primary-foreground shadow-md transition ${
      this.simulado()
        ? "bg-primary hover:opacity-95 cursor-pointer active:scale-[0.99]"
        : "bg-neutral-300 text-neutral-500 cursor-not-allowed opacity-60"
    }`;
  }

  private entrada() {
    return {
      valorJpy: parseInt(this.valorJpy().replace(/\D/g, ""), 10) || 0,
      itens: this.quantidades(),
      comunidadeId: this.podePedir() ? this.comunidadeId() || undefined : undefined,
    };
  }

  protected async handleSimularCotacao(): Promise<void> {
    const entrada = this.entrada();
    if (entrada.valorJpy <= 0) {
      this.erro.set("insira um valor válido em iene.");
      return;
    }
    if (Object.values(entrada.itens).every((q) => q === 0)) {
      this.erro.set("selecione as quantidades de itens do anúncio antes de simular.");
      return;
    }
    if (this.carregando()) return;
    this.erro.set("");
    this.carregando.set(true);
    try {
      const r = await this.pricing.calcularPreco(entrada);
      // Mudou algo enquanto calculava: o resultado já não vale
      if (JSON.stringify(entrada) === JSON.stringify(this.entrada())) this.resultado.set(r);
    } catch {
      this.erro.set("não deu para calcular agora. tente de novo.");
    } finally {
      this.carregando.set(false);
    }
  }

  protected async handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    if (!this.podePedir() || !this.simulado() || this.carregando()) return;
    const linkMercari = this.linkMercari().trim();
    if (!LINK_MERCARI.test(linkMercari)) {
      this.erro.set("cole o link do anúncio no mercari (https://jp.mercari.com/item/…).");
      return;
    }
    this.carregando.set(true);
    const erro = await erroDe(
      this.fila.criar({
        ...this.entrada(),
        linkMercari,
        formaPagamento: this.formaPagamento(),
        parcelas: this.parcelas(),
      }),
    );
    this.carregando.set(false);
    if (erro) this.erro.set(erro);
    else this.enviado.set(true);
  }

  protected novaSolicitacao(): void {
    this.enviado.set(false);
    this.valorJpy.set("");
    this.linkMercari.set("");
    this.quantidades.set({ ...QUANTIDADES_ZERADAS });
    this.formaPagamento.set("pix");
    this.parcelas.set(1);
  }
}
