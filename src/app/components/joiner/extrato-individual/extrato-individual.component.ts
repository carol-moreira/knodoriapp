import { Component, computed, inject } from "@angular/core";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { TIPO_DEBITO_META, brl } from "@/lib/financeiro-types";
import { ExtratoService } from "@/services/extrato.service";
import { EstadoListaComponent } from "@/shared/estado-lista/estado-lista.component";
import { ExtratoSectionComponent } from "./extrato-section/extrato-section.component";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

@Component({
  selector: "app-extrato-individual",
  imports: [
    IconeSolidoDirective,
    EstadoListaComponent,
    LinkPerfilComponent,
    ExtratoSectionComponent,
  ],
  templateUrl: "./extrato-individual.component.html",
  styleUrl: "./extrato-individual.component.scss",
})
export class ExtratoIndividualComponent {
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
