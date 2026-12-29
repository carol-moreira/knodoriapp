import { Component, effect, input, output, signal } from "@angular/core";
import { MessageSquare, Send, X } from "lucide-angular";
import { ITEM_META, type ItemKey, type SolicitacaoGOM } from "@/lib/gom-types";
import { DialogComponent } from "@/shared/dialog.component";
import { IconDirective } from "@/shared/icon.directive";
import { inputValue } from "@/shared/dom";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function buildDefaultMensagem(s: SolicitacaoGOM): string {
  const pagamento = s.formaPagamento === "pix" ? "PIX" : `cartão ${s.parcelas}×`;
  const itens = (Object.entries(s.itens) as [ItemKey, number][])
    .filter(([, q]) => q > 0)
    .map(([k, q]) => `${q}× ${ITEM_META[k]?.label ?? k}`)
    .join(", ");
  return `olá, ${s.joinerNome}! 🌸\n\nseu pedido (${itens}) no valor de ${brl(s.valorBrl)} via ${pagamento} foi liberado!\n\nobrigada pela confiança. 𑄝੭\n— KNODORI`;
}

export interface ComunicadoConfirm {
  id: string;
  mensagem: string;
}

@Component({
  selector: "app-comunicado-modal",
  imports: [LinkPerfilComponent, DialogComponent, IconDirective],
  templateUrl: "./comunicado-modal.component.html",
  styleUrl: "./comunicado-modal.component.scss",
})
export class ComunicadoModalComponent {
  readonly open = input.required<boolean>();
  readonly solicitacao = input.required<SolicitacaoGOM | null>();
  readonly closed = output<void>();
  readonly confirmed = output<ComunicadoConfirm>();

  protected readonly icons = { MessageSquare, Send, X };
  protected readonly brl = brl;
  protected readonly val = inputValue;

  protected readonly mensagem = signal("");

  constructor() {
    effect(() => {
      const solicitacao = this.solicitacao();
      if (this.open() && solicitacao) {
        this.mensagem.set(buildDefaultMensagem(solicitacao));
      }
    });
  }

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
