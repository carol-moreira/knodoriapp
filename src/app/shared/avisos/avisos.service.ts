import { Injectable, signal } from "@angular/core";
import type { Sucesso } from "@/lib/sucesso";

/**
 * Retorno curto de uma ação: aviso de falha no rodapé e pop-up animado quando dá certo.
 * Renderizados por <app-avisos> na raiz.
 */
@Injectable({ providedIn: "root" })
export class AvisosService {
  private readonly _aviso = signal<string | null>(null);
  readonly aviso = this._aviso.asReadonly();
  private timer: ReturnType<typeof setTimeout> | null = null;

  private readonly _sucesso = signal<Sucesso | null>(null);
  readonly sucessoAtual = this._sucesso.asReadonly();
  private timerSucesso: ReturnType<typeof setTimeout> | null = null;

  mostrar(texto: string): void {
    if (this.timer) clearTimeout(this.timer);
    this._aviso.set(texto);
    this.timer = setTimeout(() => this.fechar(), 6000);
  }

  fechar(): void {
    this._aviso.set(null);
  }

  /** Pop-up animado no meio da tela. Não bloqueia nada e fecha sozinho (ou com um toque). */
  sucesso(s: Sucesso): void {
    if (this.timerSucesso) clearTimeout(this.timerSucesso);
    // Cópia: o mesmo sucesso duas vezes seguidas recomeça a animação
    this._sucesso.set({ ...s });
    this.timerSucesso = setTimeout(() => this.fecharSucesso(), s.mensagem ? 3600 : 2600);
  }

  fecharSucesso(): void {
    this._sucesso.set(null);
  }

  /** Espera a ação; se falhar, mostra a mensagem e devolve false. Se der certo, o `sucesso`. */
  async tentar(acao: Promise<unknown>, sucesso?: Sucesso): Promise<boolean> {
    try {
      await acao;
    } catch (e) {
      this.mostrar(e instanceof Error ? e.message : "não deu certo. tente novamente.");
      return false;
    }
    if (sucesso) this.sucesso(sucesso);
    return true;
  }
}
