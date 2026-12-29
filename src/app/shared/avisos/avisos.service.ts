import { Injectable, signal } from "@angular/core";

/** Aviso curto no rodapé da tela (falha de uma ação). Renderizado por <app-avisos> na raiz. */
@Injectable({ providedIn: "root" })
export class AvisosService {
  private readonly _aviso = signal<string | null>(null);
  readonly aviso = this._aviso.asReadonly();
  private timer: ReturnType<typeof setTimeout> | null = null;

  mostrar(texto: string): void {
    if (this.timer) clearTimeout(this.timer);
    this._aviso.set(texto);
    this.timer = setTimeout(() => this.fechar(), 6000);
  }

  fechar(): void {
    this._aviso.set(null);
  }

  /** Espera a ação; se falhar, mostra a mensagem e devolve false. */
  async tentar(acao: Promise<unknown>): Promise<boolean> {
    try {
      await acao;
      return true;
    } catch (e) {
      this.mostrar(e instanceof Error ? e.message : "não deu certo. tente novamente.");
      return false;
    }
  }
}
