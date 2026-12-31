import { AtrasoService } from "@/services/atraso.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { Component, computed, inject, signal } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import {
  TIPO_DEBITO_META,
  brl,
  textoTotal,
  type Debito,
  type Devedor,
} from "@/lib/financeiro-types";
import { CobrancasService } from "@/services/cobrancas.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { CobrancaWhatsappModalComponent } from "./cobranca-whatsapp-modal/cobranca-whatsapp-modal.component";
import { DisparoModalComponent } from "./disparo-modal/disparo-modal.component";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Joiners com pagamentos pendentes (itens, fretes e taxas) + cobrança pelo WhatsApp. Fica em /financeiro. */
@Component({
  selector: "app-devedores",
  imports: [
    IconeSolidoDirective,
    AvatarComponent,
    LinkPerfilComponent,
    CobrancaWhatsappModalComponent,
    DisparoModalComponent,
    AssinaturaComponent,
    EstadoListaComponent,
  ],
  templateUrl: "./devedores.component.html",
  styleUrl: "./devedores.component.scss",
})
export class DevedoresComponent {
  protected readonly cobrancas = inject(CobrancasService);
  protected readonly TIPO_META = TIPO_DEBITO_META;
  protected readonly brl = brl;
  private readonly atraso = inject(AtrasoService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);
  protected readonly textoTotal = textoTotal;

  /** Aviso de pagamento liberado para várias joiners. */
  protected readonly disparando = signal(false);
  protected readonly cobrandoId = signal<string | null>(null);
  protected readonly cobrando = computed<Devedor | null>(
    () => this.cobrancas.devedores().find((d) => d.joinerId === this.cobrandoId()) ?? null,
  );

  protected async dispensar(d: Devedor, debito: Debito): Promise<void> {
    const porDia = this.atraso.taxa()?.base === "DIA";
    const ok = await this.confirm.confirmar({
      titulo: "dispensar a taxa de atraso?",
      mensagem: `${brl(debito.valor ?? 0)} de ${d.username} deixam de ser cobrados.${
        porDia ? " se o pagamento não chegar hoje, a taxa volta a contar a partir de amanhã." : ""
      }`,
      confirmar: "dispensar",
      icone: "caution",
    });
    if (ok) {
      await this.avisos.tentar(this.atraso.dispensar(d.joinerId, debito.id), {
        titulo: "taxa dispensada",
        icone: "like",
      });
    }
  }

  protected fmtDataHora(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
