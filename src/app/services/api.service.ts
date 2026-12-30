import { IMAGENS_POR_ENVIO } from "@/lib/imagem-types";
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
import { NavigationEnd, Router } from "@angular/router";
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

/** Espera a escrita: null se deu certo, ou a mensagem de erro para o formulário. */
export async function erroDe(acao: Promise<unknown>): Promise<string | null> {
  try {
    await acao;
    return null;
  } catch (e) {
    return e instanceof ErroApi ? e.message : "não deu certo. tente novamente.";
  }
}

/** Dado mais velho que isso é buscado de novo ao navegar. */
const VALIDADE_MS = 15_000;

export type EstadoRecurso = "carregando" | "pronto" | "erro";

/** Dados da API da conta logada. Troca de conta ou de comunidade → esvazia e recarrega. */
export interface Recurso<T> {
  valor: Signal<T>;
  estado: Signal<EstadoRecurso>;
  /** Busca de novo, mantendo o valor atual na tela. */
  recarregar: () => Promise<void>;
  /** Ajuste local (atualização otimista); o próximo `recarregar` traz o valor do servidor. */
  ajustar: (fn: (v: T) => T) => void;
}

type Recarregavel = Pick<Recurso<unknown>, "recarregar">;

@Injectable({ providedIn: "root" })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** Recursos vivos e quando cada um foi buscado. */
  private readonly recursos = new Map<Recurso<unknown>, { buscadoEm: number }>();

  constructor() {
    // Ao trocar de página ou voltar para a aba, atualiza o que já está velho
    const velhos = () => void this.atualizarTudo(VALIDADE_MS);
    inject(Router).events.subscribe((e) => e instanceof NavigationEnd && velhos());
    document.addEventListener("visibilitychange", () => !document.hidden && velhos());
  }

  get = <T>(url: string) => this.chamar<T>("GET", url);

  // Uma escrita pode mexer em outros domínios (fila, CEGs, envios…): por padrão recarrega todos
  // os dados antes de resolver. `atualizar` limita aos recursos informados.
  post = <T = void>(url: string, body: unknown = {}, atualizar?: Recarregavel[]) =>
    this.escrever<T>("POST", url, body, atualizar);
  put = <T = void>(url: string, body: unknown = {}, atualizar?: Recarregavel[]) =>
    this.escrever<T>("PUT", url, body, atualizar);
  patch = <T = void>(url: string, body: unknown = {}, atualizar?: Recarregavel[]) =>
    this.escrever<T>("PATCH", url, body, atualizar);
  delete = <T = void>(url: string, atualizar?: Recarregavel[]) =>
    this.escrever<T>("DELETE", url, undefined, atualizar);

  /** Envia um arquivo (e campos de texto) em multipart. */
  enviarArquivo<T = void>(
    url: string,
    arquivo: File | File[],
    campos: Record<string, string> = {},
  ): Promise<T> {
    const form = new FormData();
    for (const [k, v] of Object.entries(campos)) form.append(k, v);
    for (const f of Array.isArray(arquivo) ? arquivo : [arquivo]) form.append("arquivo", f, f.name);
    return this.post<T>(url, form);
  }

  /** Quantas imagens forem, em partes. Se uma parte falha, as anteriores já ficaram salvas. */
  async enviarImagens(url: string, imagens: File[]): Promise<void> {
    try {
      for (let i = 0; i < imagens.length; i += IMAGENS_POR_ENVIO) {
        const form = new FormData();
        for (const f of imagens.slice(i, i + IMAGENS_POR_ENVIO)) form.append("arquivo", f, f.name);
        await this.post(url, form, []);
      }
    } finally {
      await this.atualizarTudo();
    }
  }

  private async escrever<T>(
    metodo: string,
    url: string,
    body: unknown,
    atualizar?: Recarregavel[],
  ): Promise<T> {
    const r = await this.chamar<T>(metodo, url, body);
    if (atualizar) await Promise.all(atualizar.map((x) => x.recarregar()));
    else await this.atualizarTudo();
    return r;
  }

  /** Recarrega os recursos buscados há mais de `idadeMs`. */
  private async atualizarTudo(idadeMs = 0): Promise<void> {
    const limite = Date.now() - idadeMs;
    await Promise.all(
      [...this.recursos].filter(([, c]) => c.buscadoEm <= limite).map(([r]) => r.recarregar()),
    );
  }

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
    const controle = { buscadoEm: Infinity };

    const permitido = () => {
      const role = this.auth.user()?.role;
      return !!this.auth.contaId() && !!role && roles.includes(role);
    };
    const recarregar = async () => {
      if (!untracked(permitido)) return;
      const n = ++pedido;
      controle.buscadoEm = Date.now();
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
      this.auth.contexto();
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
    const recurso: Recurso<T> = {
      valor: valor.asReadonly(),
      estado: estado.asReadonly(),
      recarregar,
      ajustar: (fn) => {
        pedido++; // uma busca que já estava a caminho não desfaz o ajuste
        valor.update(fn);
      },
    };
    this.recursos.set(recurso as Recurso<unknown>, controle);
    inject(DestroyRef).onDestroy(() => {
      pedido++;
      this.recursos.delete(recurso as Recurso<unknown>);
    });
    return recurso;
  }
}
