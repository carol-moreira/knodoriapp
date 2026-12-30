import { Component, computed, inject, input, output, signal, type OnInit } from "@angular/core";
import { RouterLink } from "@angular/router";
import { textoCartao, type PagamentoJunto } from "@/lib/financeiro-types";
import { centsToDisplay } from "@/lib/pricing";
import { COMPROVANTE_ENVIADO } from "@/lib/sucesso";
import { erroDe } from "@/services/api.service";
import { AuthService } from "@/services/auth.service";
import { ExtratoService } from "@/services/extrato.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Pagar de uma vez os itens escolhidos em minhas compras. Pix: código copia e cola com o valor e,
 * depois, um comprovante para todos. Cartão: conversa no WhatsApp da equipe com o total pronto.
 */
@Component({
  selector: "app-pagar-itens-modal",
  imports: [DialogComponent, IconeSolidoDirective, RouterLink],
  templateUrl: "./pagar-itens-modal.component.html",
  styleUrl: "./pagar-itens-modal.component.scss",
})
export class PagarItensModalComponent implements OnInit {
  /** Ids dos itens (CegItem). */
  readonly itens = input.required<string[]>();
  readonly closed = output<void>();
  /** O comprovante foi enviado. */
  readonly pago = output<void>();

  private readonly auth = inject(AuthService);
  private readonly extrato = inject(ExtratoService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly brl = centsToDisplay;

  protected readonly dados = signal<PagamentoJunto | null>(null);
  protected readonly erro = signal("");
  protected readonly metodo = signal<"pix" | "cartao">("pix");
  protected readonly parcelas = signal(1);
  /** A pessoa tocou em pagar com Pix: mostra o código. */
  protected readonly codigoAberto = signal(false);
  protected readonly copiado = signal(false);
  protected readonly enviando = signal(false);

  protected readonly total = computed(() => {
    const d = this.dados();
    if (!d) return 0;
    if (this.metodo() === "pix") return d.totalCents;
    return d.cartao.find((o) => o.parcelas === this.parcelas())?.totalCents ?? d.totalCents;
  });

  protected readonly linkCartao = computed(() => {
    const d = this.dados();
    const user = this.auth.user();
    if (!d?.whatsapp || !user) return null;
    return `https://wa.me/${d.whatsapp}?text=${encodeURIComponent(textoCartao(d, this.parcelas(), user))}`;
  });

  ngOnInit(): void {
    void this.calcular();
  }

  protected async calcular(): Promise<void> {
    this.erro.set("");
    const conta = this.extrato.calcularPagamento(this.itens()).then((d) => this.dados.set(d));
    this.erro.set((await erroDe(conta)) ?? "");
  }

  protected escolher(metodo: "pix" | "cartao"): void {
    this.metodo.set(metodo);
    this.codigoAberto.set(false);
  }

  /** Mostra o código e já copia: é só colar no banco. */
  protected async pagarComPix(): Promise<void> {
    this.codigoAberto.set(true);
    await this.copiar();
  }

  protected async copiar(): Promise<void> {
    const codigo = this.dados()?.pix?.codigo;
    if (!codigo) return;
    try {
      await navigator.clipboard.writeText(codigo);
      this.copiado.set(true);
    } catch {
      // Sem permissão para copiar: o código está na tela para selecionar
      this.copiado.set(false);
    }
  }

  protected async anexar(): Promise<void> {
    const d = this.dados();
    if (!d || this.enviando()) return;
    const r = await this.comprovantes.pedir({
      titulo:
        d.itens.length === 1 ? d.itens[0].descricao : `comprovante de ${d.itens.length} itens`,
      mensagem: "a equipe confere e confirma o pagamento.",
      valor: d.totalCents / 100,
    });
    if (!r?.arquivo) return;
    this.enviando.set(true);
    const ok = await this.avisos.tentar(
      this.extrato.enviarComprovanteDosItens(
        d.itens.map((i) => i.id),
        r.arquivo,
      ),
      COMPROVANTE_ENVIADO,
    );
    this.enviando.set(false);
    if (ok) this.pago.emit();
  }
}
