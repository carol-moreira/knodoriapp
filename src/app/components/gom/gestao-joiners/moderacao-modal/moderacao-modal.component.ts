import { Component, computed, inject, input, output, signal } from "@angular/core";
import type { IconeNome } from "@/shared/icone-solido/icones.gerado";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { MOTIVO_MIN, TIPO_MODERACAO_META, type TipoModeracao } from "@/lib/moderacao-types";
import { ModeracaoService } from "@/services/moderacao.service";
import { DialogComponent } from "@/shared/dialog.component";
import { inputValue } from "@/shared/dom";
import { INPUT_CLS } from "../../gerenciamento-cegs/cegs.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** GOM solicita remoção ou banimento de uma joiner — com motivo obrigatório, para o admin. */
@Component({
  selector: "app-moderacao-modal",
  imports: [IconeSolidoDirective, LinkPerfilComponent, DialogComponent],
  templateUrl: "./moderacao-modal.component.html",
  styleUrl: "./moderacao-modal.component.scss",
})
export class ModeracaoModalComponent {
  readonly joiner = input.required<{ id: string; nome: string; username: string }>();
  readonly closed = output<void>();

  private readonly moderacao = inject(ModeracaoService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly META = TIPO_MODERACAO_META;
  protected readonly MOTIVO_MIN = MOTIVO_MIN;
  protected readonly val = inputValue;
  protected readonly tipos: { value: TipoModeracao; icon: IconeNome }[] = [
    { value: "REMOCAO", icon: "people-minus" },
    { value: "BANIMENTO", icon: "shield" },
  ];

  protected readonly tipo = signal<TipoModeracao>("REMOCAO");
  protected readonly motivo = signal("");
  protected readonly erro = signal("");
  protected readonly enviando = signal(false);

  protected readonly faltam = computed(() => Math.max(0, MOTIVO_MIN - this.motivo().trim().length));

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected async enviar(): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    this.erro.set("");
    try {
      await this.moderacao.solicitar(this.tipo(), this.joiner().id, this.motivo());
      this.closed.emit();
    } catch (e) {
      this.erro.set(e instanceof Error ? e.message : "não deu para enviar.");
    } finally {
      this.enviando.set(false);
    }
  }

  protected tipoClass(t: TipoModeracao): string {
    const ativo = this.tipo() === t;
    const cor =
      t === "BANIMENTO"
        ? "border-rose-300 bg-rose-50 text-rose-800"
        : "border-amber-300 bg-amber-50 text-amber-800";
    return `flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition ${
      ativo ? cor : "border-border bg-card hover:bg-muted/50"
    }`;
  }
}
