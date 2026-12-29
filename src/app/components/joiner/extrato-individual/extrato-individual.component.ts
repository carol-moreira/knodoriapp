import { Component, computed, inject } from "@angular/core";
import { CheckCircle2, Clock, CreditCard, Package, TrendingUp, Truck } from "lucide-angular";
import { TIPO_DEBITO_META, brl } from "@/lib/financeiro-types";
import { ExtratoService } from "@/services/extrato.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { IconDirective } from "@/shared/icon.directive";
import { ExtratoSectionComponent } from "./extrato-section/extrato-section.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

@Component({
  selector: "app-extrato-individual",
  imports: [EstadoListaComponent, LinkPerfilComponent, IconDirective, ExtratoSectionComponent],
  templateUrl: "./extrato-individual.component.html",
  styleUrl: "./extrato-individual.component.scss",
})
export class ExtratoIndividualComponent {
  protected readonly icons = { CheckCircle2, Clock, CreditCard, Package, TrendingUp, Truck };
  protected readonly brl = brl;

  protected readonly dados = inject(ExtratoService);
  protected readonly extrato = this.dados.extrato;
  protected readonly TIPO = TIPO_DEBITO_META;

  protected readonly entregues = computed(
    () => this.extrato().compras.filter((c) => c.entregue).length,
  );
  protected readonly fretesPend = computed(() =>
    this.extrato().fretes.reduce((t, f) => t + (f.pago ? 0 : f.valor), 0),
  );

  protected fmtDate(iso: string): string {
    return new Date(iso).toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
    });
  }
}
