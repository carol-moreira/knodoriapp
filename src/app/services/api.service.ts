import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import {
  DestroyRef,
  Injectable,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { UserRole } from "@/lib/auth";
import { AuthService, mensagemDeErro } from "./auth.service";

/** Falha de uma chamada à API, com a mensagem pronta para a tela. */
export class ErroApi extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type EstadoRecurso = "carregando" | "pronto" | "erro";

/** Dados da API da conta logada. Troca de conta → esvazia e recarrega. */
export interface Recurso<T> {
  valor: Signal<T>;
  estado: Signal<EstadoRecurso>;
  /** Busca de novo, mantendo o valor atual na tela. */
  recarregar: () => Promise<void>;
  /** Ajuste local (atualização otimista); o próximo `recarregar` traz o valor do servidor. */
  ajustar: (fn: (v: T) => T) => void;
}

@Injectable({ providedIn: "root" })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  get = <T>(url: string) => this.chamar<T>("GET", url);
  post = <T = void>(url: string, body: unknown = {}) => this.chamar<T>("POST", url, body);
  put = <T = void>(url: string, body: unknown = {}) => this.chamar<T>("PUT", url, body);
  patch = <T = void>(url: string, body: unknown = {}) => this.chamar<T>("PATCH", url, body);
  delete = <T = void>(url: string) => this.chamar<T>("DELETE", url);

  private async chamar<T>(metodo: string, url: string, body?: unknown): Promise<T> {
    try {
      return await firstValueFrom(this.http.request<T>(metodo, url, { body }));
    } catch (e) {
      const status = e instanceof HttpErrorResponse ? e.status : 0;
      throw new ErroApi(status, mensagemDeErro(e, "não deu certo. tente novamente."));
    }
  }

  /**
   * Liga um GET à conta logada, só para os roles informados (os outros ficam com `inicial`).
   * `intervaloMs` repete a consulta enquanto a aba está visível. Chame em contexto de injeção.
   */
  recurso<T>(
    url: string,
    inicial: T,
    { roles, intervaloMs }: { roles: readonly UserRole[]; intervaloMs?: number },
  ): Recurso<T> {
    const valor = signal(inicial);
    const estado = signal<EstadoRecurso>("carregando");
    let pedido = 0;

    const permitido = () => {
      const role = this.auth.user()?.role;
      return !!this.auth.contaId() && !!role && roles.includes(role);
    };
    const recarregar = async () => {
      if (!untracked(permitido)) return;
      const n = ++pedido;
      try {
        const v = await this.get<T>(url);
        // Resposta atrasada (outra conta ou outra busca já começou): ignora
        if (n !== pedido) return;
        valor.set(v);
        estado.set("pronto");
      } catch (e) {
        if (n !== pedido) return;
        console.error(`falha ao carregar ${url}`, e);
        // Se já havia dados na tela, eles continuam
        if (untracked(estado) !== "pronto") estado.set("erro");
      }
    };

    effect((onCleanup) => {
      this.auth.contaId();
      const ok = permitido();
      pedido++;
      untracked(() => {
        valor.set(inicial);
        estado.set(ok ? "carregando" : "pronto");
      });
      if (!ok) return;
      void recarregar();
      if (!intervaloMs) return;
      const t = setInterval(() => !document.hidden && void recarregar(), intervaloMs);
      onCleanup(() => clearInterval(t));
    });
    inject(DestroyRef).onDestroy(() => pedido++);

    return {
      valor: valor.asReadonly(),
      estado: estado.asReadonly(),
      recarregar,
      ajustar: (fn) => {
        pedido++; // uma busca que já estava a caminho não desfaz o ajuste
        valor.update(fn);
      },
    };
  }
}
