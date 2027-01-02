import { CampoTagsComponent } from "@/components/gom/campo-tags/campo-tags.component";
import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import { erroDe } from "@/services/api.service";
import { CegsService } from "@/services/cegs.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import { STATUS_DA_ORIGEM, statusNaOrigem, voltaDeStatus } from "@/lib/ceg-status";
import type { Origem, Pais } from "@/lib/origem";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import {
  CEG_STATUS_META,
  INPUT_CLS,
  confirmarVolta,
  type CegGOM,
  type CegStatus,
} from "../cegs.model";
import { OrigemCamposComponent } from "../origem-campos/origem-campos.component";

/** GOM edita os dados gerais da CEG (nome, origem, prazo e status). */
@Component({
  selector: "app-editar-ceg-modal",
  imports: [CampoTagsComponent, DialogComponent, IconeSolidoDirective, OrigemCamposComponent],
  templateUrl: "./editar-ceg-modal.component.html",
  styleUrl: "./editar-ceg-modal.component.scss",
})
export class EditarCegModalComponent {
  readonly open = input.required<boolean>();
  readonly ceg = input.required<CegGOM | null>();
  readonly closed = output<void>();

  private readonly cegs = inject(CegsService);
  private readonly confirm = inject(ConfirmService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly STATUS_META = CEG_STATUS_META;
  protected readonly val = inputValue;

  protected readonly nome = signal("");
  protected readonly origem = signal<Origem>("INTER");
  protected readonly pais = signal<Pais | "">("");
  protected readonly prazo = signal("");
  protected readonly status = signal<CegStatus>("ABERTA");
  protected readonly tags = signal<string[]>([]);
  protected readonly statusList = computed(() => STATUS_DA_ORIGEM[this.origem()]);

  protected readonly erro = signal("");
  protected readonly salvando = signal(false);

  protected readonly canSave = computed(
    () =>
      this.nome().trim().length > 0 &&
      this.prazo().length > 0 &&
      (this.origem() === "NACIONAL" || !!this.pais()),
  );

  /** Cada origem tem os seus status: o escolhido passa para o equivalente. */
  protected trocarOrigem(origem: Origem): void {
    this.origem.set(origem);
    this.status.update((s) => statusNaOrigem(s, origem));
  }

  constructor() {
    effect(() => {
      const ceg = this.ceg();
      if (this.open() && ceg) {
        this.nome.set(ceg.nome);
        this.origem.set(ceg.origem);
        this.pais.set(ceg.pais ?? "");
        this.prazo.set(ceg.prazo);
        this.status.set(ceg.status);
        this.tags.set(ceg.tags);
        this.erro.set("");
      }
    });
  }

  protected onOpenChange(open: boolean): void {
    if (!open) this.closed.emit();
  }

  protected async salvar(): Promise<void> {
    const ceg = this.ceg();
    if (!ceg || !this.canSave() || this.salvando()) return;
    if (
      ceg.tipo !== "CAIXA_MERCARI" &&
      voltaDeStatus(ceg.status, this.status(), this.origem()) &&
      !(await this.confirm.confirmar(confirmarVolta(ceg.nome, this.status())))
    ) {
      return;
    }
    const dados = {
      nome: this.nome().trim(),
      prazo: this.prazo(),
      // Na caixa mercari a origem é fixa e o status muda pelas ações da fila
      ...(ceg.tipo === "CAIXA_MERCARI"
        ? {}
        : {
            status: this.status(),
            tags: this.tags(),
            origem: this.origem(),
            pais: (this.origem() === "INTER" && this.pais()) || undefined,
          }),
    };
    this.salvando.set(true);
    const erro = await erroDe(this.cegs.editar(ceg.id, dados));
    this.salvando.set(false);
    this.erro.set(erro ?? "");
    if (!erro) this.closed.emit();
  }
}
