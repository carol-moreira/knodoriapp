import { Component, computed, inject, input, output, signal } from "@angular/core";
import { CegsService } from "@/services/cegs.service";
import { ClaimsService } from "@/services/claims.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { DialogComponent } from "@/shared/dialog.component";
import type { CegGOM } from "../cegs.model";

/** Exclusão da CEG: o que acontece com os itens dela, ou por que ela não pode ser excluída. */
@Component({
  selector: "app-excluir-ceg-modal",
  imports: [DialogComponent],
  templateUrl: "./excluir-ceg-modal.component.html",
  styleUrl: "./excluir-ceg-modal.component.scss",
})
export class ExcluirCegModalComponent {
  readonly ceg = input.required<CegGOM>();
  readonly closed = output<void>();

  private readonly cegs = inject(CegsService);
  private readonly claims = inject(ClaimsService);
  private readonly confirm = inject(ConfirmService);
  private readonly avisos = inject(AvisosService);

  protected readonly destino = signal<"BANCO" | "EXCLUIR">("BANCO");
  protected readonly salvando = signal(false);
  protected readonly itens = computed(() => this.claims.itensDa(this.ceg().id));
  protected readonly comprados = computed(
    () => this.itens().filter((i) => i.status === "CONFIRMADO").length,
  );
  protected readonly bloqueada = computed(
    () => this.comprados() > 0 || (this.ceg().tipo === "CAIXA_MERCARI" && this.ceg().qtdItens > 0),
  );
  protected readonly naFila = computed(() => this.claims.pendentesDa(this.ceg().id).length);

  protected async excluir(): Promise<void> {
    if (this.salvando()) return;
    const { id, nome } = this.ceg();
    const n = this.itens().length;
    const ok = await this.confirm.confirmar({
      titulo: `excluir ${nome}?`,
      mensagem: `${n && this.destino() === "EXCLUIR" ? "os itens são excluídos junto. " : ""}não dá para desfazer.`,
      confirmar: "excluir CEG",
    });
    if (!ok) return;
    this.salvando.set(true);
    const feito = await this.avisos.tentar(this.cegs.excluir(id, this.destino()), {
      titulo: "CEG excluída",
      icone: "delete",
    });
    this.salvando.set(false);
    if (feito) this.closed.emit();
  }
}
