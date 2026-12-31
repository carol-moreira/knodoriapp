import { Component, computed, inject, input, linkedSignal, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ROTA_COMUNIDADES } from "@/lib/club";
import { ClubService } from "@/services/club.service";
import { ComunidadeService } from "@/services/comunidade.service";
import { AvisosService } from "@/shared/avisos/avisos.service";
import { ConfirmService } from "@/shared/confirm-dialog/confirm.service";
import { inputValue } from "@/shared/dom";
import { IconeSolidoDirective } from "@/shared/icone-solido/icone-solido.directive";

/**
 * Entrada em uma comunidade: escolher na lista do dori.club ou digitar um código. O código serve para as
 * trancadas (espera a aprovação) e para entrar na equipe como admin.
 */
@Component({
  selector: "app-entrar-comunidade",
  imports: [IconeSolidoDirective, RouterLink],
  templateUrl: "./entrar-comunidade.component.html",
  styleUrl: "./entrar-comunidade.component.scss",
})
export class EntrarComunidadeComponent {
  protected readonly comunidade = inject(ComunidadeService);
  private readonly avisos = inject(AvisosService);
  private readonly confirm = inject(ConfirmService);
  private readonly club = inject(ClubService);
  protected readonly ROTA_COMUNIDADES = ROTA_COMUNIDADES;
  protected readonly val = inputValue;

  protected readonly codigo = signal("");
  protected readonly enviando = signal(false);
  protected readonly erro = signal("");
  /** Quem já está em uma comunidade só abre o formulário se quiser entrar em outra. */
  readonly abrir = input(false);
  /** Já na tela de comunidades: não repete o caminho até ela. */
  readonly noClub = input(false);
  protected readonly aberto = linkedSignal(() => this.abrir());
  protected readonly semComunidade = computed(
    () =>
      this.comunidade.recursoMinhas.estado() === "pronto" && this.comunidade.minhas().length === 0,
  );

  protected async pedir(): Promise<void> {
    if (!this.codigo().trim() || this.enviando()) return;
    this.enviando.set(true);
    this.erro.set("");
    try {
      const r = await this.comunidade.pedirEntrada(this.codigo());
      this.codigo.set("");
      await this.club.depois(r);
    } catch (e) {
      this.erro.set((e as Error).message);
    } finally {
      this.enviando.set(false);
    }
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
