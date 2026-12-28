import { Component, computed, inject, signal } from "@angular/core";
import { Clock, KeyRound } from "lucide-angular";
import { ComunidadeService } from "@/services/comunidade.service";
import { erroDe } from "@/services/api.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { IconDirective } from "@/shared/icon.directive";

/** A joiner digita o código que pediu à GOM; ela entra quando a equipe aprova. */
@Component({
  selector: "app-entrar-comunidade",
  imports: [IconDirective],
  templateUrl: "./entrar-comunidade.component.html",
  styleUrl: "./entrar-comunidade.component.scss",
})
export class EntrarComunidadeComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);

  protected readonly icons = { Clock, KeyRound };
  protected readonly val = inputValue;

  protected readonly codigo = signal("");
  protected readonly enviando = signal(false);
  protected readonly erro = signal("");
  /** Quem já está em uma comunidade só abre o formulário se quiser entrar em outra. */
  protected readonly aberto = signal(false);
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
    });
    if (ok) await this.avisos.tentar(this.comunidade.cancelarEntrada(id));
  }
}
