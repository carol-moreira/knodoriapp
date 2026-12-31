import { ErrorHandler, Injectable, inject, signal } from "@angular/core";
import { atualizarSeAntiga } from "@/lib/versao";
import { reportLovableError } from "@/lib/lovable-error-reporting";

/** Último erro não tratado — quando presente, o App mostra a tela "esta página não carregou". */
@Injectable({ providedIn: "root" })
export class AppErrorService {
  private readonly _error = signal<unknown>(null);
  readonly error = this._error.asReadonly();

  /** Para onde a pessoa ia quando a navegação falhou. */
  destino: string | null = null;

  set(error: unknown): void {
    this._error.set(error ?? new Error("erro desconhecido."));
  }

  reset(): void {
    this._error.set(null);
  }
}

/**
 * ErrorHandler global (substitui o errorComponent da rota raiz do TanStack Router).
 * Erros de renderização/eventos não tratados derrubam a tela para o fallback de erro. Se a aba está em uma
 * versão antiga do app, ela abre na nova em vez de mostrar o erro.
 */
@Injectable()
export class AppErrorHandler implements ErrorHandler {
  private readonly errors = inject(AppErrorService);

  handleError(error: unknown): void {
    console.error(error);
    reportLovableError(error, { boundary: "angular_root_error_handler" });
    const destino = this.errors.destino ?? window.location.pathname + window.location.search;
    this.errors.destino = null;
    void atualizarSeAntiga(destino).then((abriu) => {
      if (!abriu) this.errors.set(error);
    });
  }
}
