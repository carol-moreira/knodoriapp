import { Component, computed, inject, signal } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { TIPO_DEBITO_META, brl, textoTotal, type Devedor } from "@/lib/financeiro-types";
import { CobrancasService } from "@/services/cobrancas.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { AvatarComponent } from "@/shared/avatar/avatar.component";
import { CobrancaWhatsappModalComponent } from "../cobranca-whatsapp-modal/cobranca-whatsapp-modal.component";
import { DisparoModalComponent } from "../disparo-modal/disparo-modal.component";
import { AssinaturaComponent } from "@/shared/assinatura/assinatura.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Joiners com pagamentos pendentes (itens, fretes e taxas) + cobrança pelo WhatsApp. */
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
  protected readonly textoTotal = textoTotal;

  /** Aviso de pagamento liberado para várias joiners. */
  protected readonly disparando = signal(false);
  protected readonly cobrandoId = signal<string | null>(null);
  protected readonly cobrando = computed<Devedor | null>(
    () => this.cobrancas.devedores().find((d) => d.joinerId === this.cobrandoId()) ?? null,
  );

  protected fmtDataHora(iso: string): string {
    return new Date(iso).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
}
