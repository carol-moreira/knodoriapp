import { Component, computed, inject, input, signal } from "@angular/core";
import { CegsService } from "@/services/cegs.service";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import type { CegGOM } from "../gerenciamento-cegs/cegs.model";

/**
 * A equipe confirma que todos os itens (ou pedidos da caixa) foram pagos. Só depois disso o frete e as
 * taxas podem ser cobrados.
 */
@Component({
  selector: "app-pagamentos-confirmados",
  imports: [AssinaturaComponent, IconeSolidoDirective],
  templateUrl: "./pagamentos-confirmados.component.html",
  styleUrl: "./pagamentos-confirmados.component.scss",
})
export class PagamentosConfirmadosComponent {
  readonly ceg = input.required<CegGOM>();

  private readonly cegs = inject(CegsService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly enviando = signal(false);

  /** A de agora: quem abriu o modal passou a CEG de antes da confirmação. */
  protected readonly atual = computed(() => this.cegs.porId(this.ceg().id) ?? this.ceg());
  protected readonly situacao = computed(() => this.cegs.situacaoPagamentos(this.atual()));

  protected async confirmar(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "todos os pagamentos foram realizados?",
      mensagem: `isso libera a cobrança de frete e taxas da ${this.atual().nome}. joiners não recebem aviso.`,
      confirmar: "confirmar",
      icone: "check-one",
      suave: true,
    });
    if (ok) await this.enviar(this.cegs.confirmarPagamentos(this.atual().id));
  }

  protected async desfazer(): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: "desfazer a confirmação?",
      mensagem:
        "novas cobranças de frete e taxas ficam bloqueadas até confirmar de novo. as que já saíram continuam valendo.",
      confirmar: "desfazer",
      icone: "back",
    });
    if (ok) await this.enviar(this.cegs.desfazerPagamentos(this.atual().id));
  }

  private async enviar(acao: Promise<void>): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    await this.avisos.tentar(acao);
    this.enviando.set(false);
  }
}
