import {
  Injectable,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type Signal,
} from "@angular/core";
import type { Conversa, Mensagem, NovaMensagem } from "@/lib/mensagens-types";
import { ApiService } from "./api.service";
import { NotificacoesService } from "./notificacoes.service";

/** Consulta da conversa aberta. */
const INTERVALO_CONVERSA_MS = 4_000;

/** Mensagens da conversa aberta na tela. */
export interface ConversaAberta {
  /** null = carregando. */
  mensagens: Signal<Mensagem[] | null>;
  falhou: Signal<boolean>;
  recarregar: () => Promise<void>;
}

/** Mensagens diretas joiner ↔ GOM. O id de uma conversa é o da pessoa do outro lado. */
@Injectable({ providedIn: "root" })
export class MensagensService {
  private readonly api = inject(ApiService);
  private readonly notificacoes = inject(NotificacoesService);

  readonly recurso = this.api.recurso<Conversa[]>("/api/conversas", [], {
    roles: ["GOM", "JOINER"],
    intervaloMs: 20_000,
  });
  readonly conversas = this.recurso.valor;

  /** Total de mensagens recebidas e não lidas (badge da navegação). */
  readonly naoLidas = computed(() => this.conversas().reduce((t, c) => t + c.naoLidas, 0));

  /**
   * Acompanha a conversa `id` enquanto a tela existir: busca, repete a cada poucos segundos com a
   * aba visível e marca como lido o que apareceu. Chame em contexto de injeção.
   */
  acompanhar(id: Signal<string | null>): ConversaAberta {
    const mensagens = signal<Mensagem[] | null>(null);
    const falhou = signal(false);
    let busca = 0;

    const recarregar = async () => {
      const pessoa = untracked(id);
      if (!pessoa) return;
      const n = ++busca;
      try {
        const lista = await this.api.get<Mensagem[]>(`${url(pessoa)}/mensagens`);
        if (n !== busca) return;
        mensagens.set(lista);
        falhou.set(false);
        const nova = lista.filter((m) => !m.minha && !m.lida).at(-1);
        if (nova && !document.hidden) await this.marcarLidas(pessoa, nova.data);
      } catch {
        if (n === busca) falhou.set(true);
      }
    };

    effect((onCleanup) => {
      const pessoa = id();
      busca++;
      untracked(() => {
        mensagens.set(null);
        falhou.set(false);
      });
      if (!pessoa) return;
      void recarregar();
      const t = setInterval(() => !document.hidden && void recarregar(), INTERVALO_CONVERSA_MS);
      onCleanup(() => {
        busca++;
        clearInterval(t);
      });
    });
    return { mensagens: mensagens.asReadonly(), falhou: falhou.asReadonly(), recarregar };
  }

  /** Envia texto e/ou imagens — basta um dos dois. */
  enviar(
    pessoa: string,
    { texto, pedidoId, imagens = [] }: NovaMensagem,
    aberta: ConversaAberta,
  ): Promise<void> {
    const form = new FormData();
    form.append("texto", texto);
    if (pedidoId) form.append("pedidoId", pedidoId);
    for (const f of imagens) form.append("arquivo", f, f.name);
    return this.api.post(`${url(pessoa)}/mensagens`, form, [aberta, this.recurso]);
  }

  private marcarLidas(pessoa: string, ate: string): Promise<void> {
    return this.api.post(`${url(pessoa)}/lidas`, { ate }, [
      this.recurso,
      this.notificacoes.recurso,
    ]);
  }
}

const url = (pessoa: string) => `/api/conversas/${encodeURIComponent(pessoa)}`;
