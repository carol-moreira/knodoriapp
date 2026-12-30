import { AtrasoAjustesComponent } from "./atraso-ajustes/atraso-ajustes.component";
import { Component, inject, input, linkedSignal } from "@angular/core";
import { Router } from "@angular/router";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { PainelTaxasComponent } from "../painel-taxas/painel-taxas.component";
import { ComunidadeAjustesComponent } from "./comunidade-ajustes/comunidade-ajustes.component";
import { MensagensAjustesComponent } from "./mensagens-ajustes/mensagens-ajustes.component";
import { RecebimentoAjustesComponent } from "./recebimento-ajustes/recebimento-ajustes.component";

type Aba = "comunidade" | "recebimento" | "mensagens" | "taxas";

const ABAS: { value: Aba; label: string; icon: IconeNome }[] = [
  { value: "comunidade", label: "comunidade & admins", icon: "peoples" },
  { value: "recebimento", label: "recebimento", icon: "bill" },
  { value: "mensagens", label: "mensagens", icon: "message" },
  { value: "taxas", label: "taxas", icon: "percentage" },
];

/**
 * Rota "/ajustes" — comunidade (admins), recebimento, mensagens prontas e taxas.
 * Perfil fica em /perfil/:username; senha, em /preferencias; cores, no menu da foto.
 */
@Component({
  selector: "app-ajustes",
  imports: [
    AtrasoAjustesComponent,
    IconeSolidoDirective,
    PainelTaxasComponent,
    ComunidadeAjustesComponent,
    MensagensAjustesComponent,
    RecebimentoAjustesComponent,
  ],
  templateUrl: "./ajustes.component.html",
  styleUrl: "./ajustes.component.scss",
})
export class AjustesComponent {
  /** Query param `?aba=` — abre direto numa aba (ex.: ?aba=taxas). */
  readonly aba = input<string | undefined>();

  /** Query param `?modelo=` — mensagem que já abre para editar. */
  readonly modelo = input<string | undefined>();

  private readonly router = inject(Router);

  protected readonly abas = ABAS;
  protected readonly atual = linkedSignal<Aba>(() => {
    const aba = this.aba();
    return ABAS.some((a) => a.value === aba) ? (aba as Aba) : "comunidade";
  });

  protected selecionar(aba: Aba): void {
    this.atual.set(aba);
    void this.router.navigate([], { queryParams: { aba }, replaceUrl: true });
  }

  protected abaClass(aba: Aba): string {
    return `flex shrink-0 items-center gap-1.5 rounded-pill px-3.5 py-1.5 text-xs font-medium transition ${
      this.atual() === aba
        ? "bg-primary text-primary-foreground shadow-sm"
        : "bg-muted text-muted-foreground hover:text-foreground"
    }`;
  }
}
