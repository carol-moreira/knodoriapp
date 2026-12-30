import { Component, computed, inject, input, linkedSignal, output } from "@angular/core";
import { RouterLink } from "@angular/router";
import { MensagensProntasService } from "@/services/mensagens-prontas.service";
import { ITEM_META, type ItemKey, type SolicitacaoGOM } from "@/lib/gom-types";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function valoresDoPedido(s: SolicitacaoGOM) {
  const pagamento = s.formaPagamento === "pix" ? "PIX" : `cartão ${s.parcelas}×`;
  const itens = (Object.entries(s.itens) as [ItemKey, number][])
    .filter(([, q]) => q > 0)
    .map(([k, q]) => `${q}× ${ITEM_META[k]?.label ?? k}`)
    .join(", ");
  return { nome: s.joinerNome.split(" ")[0], itens, valor: brl(s.valorBrl), pagamento };
}

export interface ComunicadoConfirm {
  id: string;
  mensagem: string;
}

@Component({
  selector: "app-comunicado-modal",
  imports: [RouterLink, LinkPerfilComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./comunicado-modal.component.html",
  styleUrl: "./comunicado-modal.component.scss",
})
export class ComunicadoModalComponent {
  readonly open = input.required<boolean>();
  readonly solicitacao = input.required<SolicitacaoGOM | null>();
  readonly closed = output<void>();
  readonly confirmed = output<ComunicadoConfirm>();
  protected readonly brl = brl;
  protected readonly val = inputValue;

  private readonly prontas = inject(MensagensProntasService);
  private readonly textoPronto = computed(() => {
    const s = this.solicitacao();
    return s ? this.prontas.montar("liberar_pagamento", valoresDoPedido(s)) : "";
  });
  /** A lista recarrega sozinha: o que já foi digitado só se perde se o texto pronto mudar. */
  protected readonly mensagem = linkedSignal(() => {
    this.open();
    return this.textoPronto();
  });

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  /** O comprovante é conferido em seguida; a mensagem vai no aviso de pagamento confirmado. */
  protected handleSend(): void {
    const solicitacao = this.solicitacao();
    const mensagem = this.mensagem().trim();
    if (solicitacao && mensagem) this.confirmed.emit({ id: solicitacao.id, mensagem });
  }
}
