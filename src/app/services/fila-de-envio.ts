import { signal } from "@angular/core";
import { ErroApi } from "./api.service";

export type EstadoEnvio = "enviando" | "falhou";

/** Mensagem que a pessoa já mandou e o servidor ainda não confirmou. */
export interface Envio<T> {
  /** Vai junto com a mensagem: tentar de novo não cria outra (`envioId` na API). */
  id: string;
  sala: string;
  dados: T;
  data: string; // ISO, relógio do aparelho
  estado: EstadoEnvio;
  /** Por que falhou, quando o servidor disse. */
  erro?: string;
}

/**
 * Mensagens a caminho. A tela mostra cada uma na hora e libera o campo; aqui elas saem uma de cada
 * vez por sala, na ordem em que foram escritas. A fila é do service, então trocar de tela não
 * interrompe o envio.
 */
export class FilaDeEnvio<T> {
  private readonly _envios = signal<Envio<T>[]>([]);
  readonly envios = this._envios.asReadonly();
  /** Salas com envio em andamento. */
  private readonly ocupadas = new Set<string>();

  /** `mandar` resolve quando a mensagem está gravada (e, se a sala estiver aberta, na tela). */
  constructor(
    private readonly mandar: (envio: Envio<T>) => Promise<void>,
    private readonly limiteMs: (dados: T) => number,
  ) {}

  da(sala: string): Envio<T>[] {
    return this._envios().filter((e) => e.sala === sala);
  }

  adicionar(sala: string, dados: T): void {
    const envio: Envio<T> = {
      id: crypto.randomUUID(),
      sala,
      dados,
      data: new Date().toISOString(),
      estado: "enviando",
    };
    this._envios.update((l) => [...l, envio]);
    void this.andar(sala);
  }

  reenviar(id: string): void {
    const envio = this._envios().find((e) => e.id === id && e.estado === "falhou");
    if (!envio) return;
    this.mudar(id, { estado: "enviando", erro: undefined });
    void this.andar(envio.sala);
  }

  descartar(id: string): void {
    this._envios.update((l) => l.filter((e) => e.id !== id));
  }

  /** Tira as que já apareceram na leitura do chat (a resposta do envio pode ter se perdido). */
  confirmar(ids: Set<string>): void {
    if (this._envios().some((e) => ids.has(e.id))) {
      this._envios.update((l) => l.filter((e) => !ids.has(e.id)));
    }
  }

  /** Outra conta entrou (ou a sessão acabou): nada do que estava aqui pode sair por ela. */
  limpar(): void {
    this._envios.set([]);
  }

  private mudar(id: string, patch: Partial<Envio<T>>): void {
    this._envios.update((l) => l.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  private async andar(sala: string): Promise<void> {
    if (this.ocupadas.has(sala)) return;
    this.ocupadas.add(sala);
    try {
      let envio: Envio<T> | undefined;
      while ((envio = this.da(sala).find((e) => e.estado === "enviando"))) {
        try {
          await noPrazo(this.mandar(envio), this.limiteMs(envio.dados));
          this.descartar(envio.id);
        } catch (e) {
          this.mudar(envio.id, {
            estado: "falhou",
            erro: e instanceof ErroApi && e.status > 0 ? e.message : undefined,
          });
        }
      }
    } finally {
      this.ocupadas.delete(sala);
    }
  }
}

function noPrazo<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const prazo = new Promise<never>((_, recusar) => {
    t = setTimeout(() => recusar(new Error("sem resposta")), ms);
  });
  return Promise.race([p, prazo]).finally(() => clearTimeout(t));
}
