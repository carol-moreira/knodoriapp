import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";
import { ComunidadeService } from "@/services/comunidade.service";
import { erroDe } from "@/services/api.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/** A pessoa digita um código e entra quando aprovam: como joiner ou, com o da equipe, como admin. */
@Component({
  selector: "app-entrar-comunidade",
  imports: [IconeSolidoDirective],
  templateUrl: "./entrar-comunidade.component.html",
  styleUrl: "./entrar-comunidade.component.scss",
})
export class EntrarComunidadeComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  protected readonly val = inputValue;

  protected readonly codigo = signal("");
  protected readonly enviando = signal(false);
  protected readonly erro = signal("");
  /** Quem já está em uma comunidade só abre o formulário se quiser entrar em outra. */
  readonly abrir = input(false);
  protected readonly aberto = linkedSignal(() => this.abrir());
  protected readonly semComunidade = computed(
    () =>
      this.comunidade.recursoMinhas.estado() === "pronto" && this.comunidade.minhas().length === 0,
  );

  protected async pedir(): Promise<void> {
    if (!this.codigo().trim() || this.enviando()) return;
    this.enviando.set(true);
    const erro = await erroDe(this.comunidade.pedirEntrada(this.codigo()));
    this.enviando.set(false);
    this.erro.set(erro ?? "");
    if (!erro) this.codigo.set("");
  }

  protected async cancelar(id: string, nome: string): Promise<void> {
    const ok = await this.confirm.confirmar({
      titulo: `cancelar o pedido para entrar na ${nome}?`,
      confirmar: "cancelar pedido",
      icone: "forbid",
    });
    if (ok) await this.avisos.tentar(this.comunidade.cancelarEntrada(id));
  }
}
