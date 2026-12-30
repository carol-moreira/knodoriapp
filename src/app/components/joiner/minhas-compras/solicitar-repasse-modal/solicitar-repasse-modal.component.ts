import { Component, computed, effect, inject, input, output, signal } from "@angular/core";
import { AvisosService } from "@/shared/avisos/avisos.service";
import type { JoinerCadastro } from "@/lib/repasse-types";
import { ComprovanteService } from "@/shared/comprovante/comprovante.service";
import { DialogComponent } from "@/shared/dialog.component";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";
import { inputValue } from "@/shared/dom";
import { RepassesService } from "@/services/repasses.service";
import { INPUT_CLS, brl, type ItemRepasse } from "../minhas-compras.model";
import { LinkPerfilComponent } from "@/shared/link-perfil/link-perfil.component";

/** Repasse de um item já pago para outra joiner da comunidade. Vive só enquanto está aberto. */
@Component({
  selector: "app-solicitar-repasse-modal",
  imports: [LinkPerfilComponent, DialogComponent, IconeSolidoDirective],
  templateUrl: "./solicitar-repasse-modal.component.html",
  styleUrl: "./solicitar-repasse-modal.component.scss",
})
export class SolicitarRepasseModalComponent {
  readonly item = input.required<ItemRepasse>();
  readonly closed = output<void>();

  private readonly repasses = inject(RepassesService);
  private readonly comprovantes = inject(ComprovanteService);
  private readonly avisos = inject(AvisosService);
  protected readonly INPUT_CLS = INPUT_CLS;
  protected readonly brl = brl;
  protected readonly val = inputValue;

  protected readonly username = signal("");
  protected readonly destinatario = signal<JoinerCadastro | null>(null);
  protected readonly naoEncontrada = signal(false);
  protected readonly pagamentoOk = signal(false);
  protected readonly obs = signal("");
  protected readonly comprovante = signal<File | null>(null);
  protected readonly sending = signal(false);
  protected readonly erro = signal("");

  protected readonly podeEnviar = computed(
    () => !!this.destinatario() && this.pagamentoOk() && !!this.comprovante() && !this.sending(),
  );

  constructor() {
    // Procura a joiner um instante depois da última tecla
    effect((onCleanup) => {
      const username = this.username().trim().replace(/^@+/, "");
      this.destinatario.set(null);
      this.naoEncontrada.set(false);
      if (username.length < 3) return;
      let atual = true;
      const timer = setTimeout(async () => {
        try {
          const joiner = await this.repasses.buscarJoiner(username);
          if (!atual) return;
          this.destinatario.set(joiner);
          this.naoEncontrada.set(!joiner);
        } catch {
          if (atual) this.erro.set("não deu para fazer a busca. tente de novo.");
        }
      }, 400);
      onCleanup(() => {
        atual = false;
        clearTimeout(timer);
      });
    });
  }

  /** Comprovante do pix que a destinatária fez para a remetente. */
  protected async anexarComprovante(): Promise<void> {
    const r = await this.comprovantes.pedir({
      titulo: "comprovante do repasse",
      mensagem: "anexe o pix que você recebeu de quem vai ficar com o item.",
      valor: this.item().valor,
      confirmar: "anexar",
    });
    if (r?.arquivo) this.comprovante.set(r.arquivo);
  }

  protected onOpenChange(open: boolean): void {
    if (!open && !this.sending()) this.closed.emit();
  }

  protected async handleConfirm(): Promise<void> {
    const destinatario = this.destinatario();
    const comprovante = this.comprovante();
    if (!destinatario || !this.pagamentoOk() || !comprovante) return;
    this.sending.set(true);
    this.erro.set("");
    try {
      await this.repasses.solicitar({
        origem: this.item().origem,
        refId: this.item().refId,
        destinatarioId: destinatario.id,
        observacao: this.obs().trim() || undefined,
        comprovante,
      });
      this.closed.emit();
      this.avisos.sucesso({
        titulo: "repasse solicitado",
        mensagem: "a equipe confere e te avisa.",
        icone: "transfer",
      });
    } catch (err) {
      this.erro.set(err instanceof Error ? err.message : "erro ao solicitar repasse.");
    } finally {
      this.sending.set(false);
    }
  }
}
