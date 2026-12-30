import { InjectionToken, computed, effect, inject, untracked, type Signal } from "@angular/core";
import type { Conversa, Mensagem, MensagemNaTela, NovaMensagem } from "@/lib/mensagens-types";
import type { UserRole } from "@/lib/auth";
import { ApiService, type Recurso } from "./api.service";
import { AuthService } from "./auth.service";
import { chatAoVivo } from "./chat-ao-vivo";
import { FilaDeEnvio, type Envio } from "./fila-de-envio";
import { NotificacoesService } from "./notificacoes.service";

/** Mensagens da conversa aberta na tela, com as que ainda estão sendo enviadas no fim. */
export interface ConversaAberta {
  /** null = carregando. */
  mensagens: Signal<MensagemNaTela[] | null>;
  falhou: Signal<boolean>;
  recarregar: () => Promise<void>;
}

/** Rascunho a caminho, com os endereços locais das imagens. */
type Rascunho = NovaMensagem & { previas: string[] };

export interface ConfigChat {
  /** GET com a lista de conversas. */
  lista: string;
  roles: readonly UserRole[];
  intervaloMs: number;
  /** Endereço de uma conversa: recebe `/mensagens` e `/lidas` no fim. */
  conversa: (id: string) => string;
  /** O id gravado é este prefixo + o `envioId`. */
  prefixo: string;
}

/** O chat das telas que servem a mais de um (`CaixaConversasComponent`). */
export const CHAT_DIRETO = new InjectionToken<ChatDireto>("CHAT_DIRETO");

/** Conversas de um para um, com envio na hora e leitura incremental: diretas e suporte. */
export abstract class ChatDireto {
  private readonly api = inject(ApiService);
  private readonly notificacoes = inject(NotificacoesService);

  readonly recurso: Recurso<Conversa[]>;
  readonly conversas: Signal<Conversa[]>;

  /** Total de mensagens recebidas e não lidas (badge da navegação). */
  readonly naoLidas = computed(() => this.conversas().reduce((t, c) => t + c.naoLidas, 0));

  /** Mensagens a caminho, de todas as conversas. */
  private readonly fila = new FilaDeEnvio<Rascunho>(
    (envio) => this.mandar(envio),
    (r) => (r.imagens?.length ? 120_000 : 20_000),
  );
  /** Conversas na tela: recebem a mensagem assim que ela é gravada. */
  private readonly abertas = new Set<(pessoa: string, m: Mensagem) => void>();

  protected constructor(private readonly config: ConfigChat) {
    const { lista, roles, intervaloMs } = config;
    this.recurso = this.api.recurso<Conversa[]>(lista, [], { roles, intervaloMs });
    this.conversas = this.recurso.valor;
    const conta = inject(AuthService).contaId;
    effect(() => {
      conta();
      untracked(() => this.fila.limpar());
    });
    // Libera as prévias das mensagens que saíram da fila
    let previas = new Set<string>();
    effect(() => {
      const atuais = new Set(this.fila.envios().flatMap((e) => e.dados.previas));
      for (const u of previas) if (!atuais.has(u)) URL.revokeObjectURL(u);
      previas = atuais;
    });
  }

  /**
   * Acompanha a conversa `id` enquanto a tela existir: busca o que chega e marca como lido o que
   * apareceu. Chame em contexto de injeção.
   */
  acompanhar(id: Signal<string | null>): ConversaAberta {
    let marcando = false;
    const chat = chatAoVivo<Mensagem>({
      sala: id,
      buscar: (pessoa, desde) =>
        this.api.get(`${this.config.conversa(pessoa)}/mensagens${desde ? `?desde=${desde}` : ""}`),
      aoLer: (pessoa, novas) => {
        this.fila.confirmar(new Set(novas.map((m) => m.id.replace(this.config.prefixo, ""))));
        const naoLida = untracked(chat.mensagens)
          ?.filter((m) => !m.minha && !m.lida)
          .at(-1);
        if (!naoLida || marcando || document.hidden) return;
        marcando = true;
        this.marcarLidas(pessoa, naoLida.data)
          .then(() =>
            chat.ajustar((l) =>
              l.map((m) => (!m.minha && m.data <= naoLida.data ? { ...m, lida: true } : m)),
            ),
          )
          .catch(() => undefined) // tenta de novo na próxima leitura
          .finally(() => (marcando = false));
      },
    });
    effect((onCleanup) => {
      this.abertas.add(chat.acrescentar);
      onCleanup(() => this.abertas.delete(chat.acrescentar));
    });
    const mensagens = computed<MensagemNaTela[] | null>(() => {
      const pessoa = id();
      const lista = chat.mensagens();
      if (!pessoa || !lista) return null;
      const gravadas = new Set(lista.map((m) => m.id));
      const aCaminho = this.fila.da(pessoa).filter((e) => !gravadas.has(this.idNoServidor(e)));
      return [...lista, ...aCaminho.map((e) => this.naTela(e))];
    });
    return { mensagens, falhou: chat.falhou, recarregar: chat.recarregar };
  }

  /** Envia texto e/ou imagens — basta um dos dois. Aparece na conversa na hora. */
  enviar(pessoa: string, nova: NovaMensagem): void {
    const previas = (nova.imagens ?? []).map((f) => URL.createObjectURL(f));
    this.fila.adicionar(pessoa, { ...nova, previas });
  }

  /** `id` do envio (`MensagemNaTela.envio`). */
  reenviar(id: string): void {
    this.fila.reenviar(id);
  }

  descartar(id: string): void {
    this.fila.descartar(id);
  }

  private async mandar(envio: Envio<Rascunho>): Promise<void> {
    const { texto, pedidoId, imagens = [] } = envio.dados;
    const form = new FormData();
    form.append("envioId", envio.id);
    form.append("texto", texto);
    if (pedidoId) form.append("pedidoId", pedidoId);
    for (const f of imagens) form.append("arquivo", f, f.name);
    const gravada = await this.api.post<Mensagem>(
      `${this.config.conversa(envio.sala)}/mensagens`,
      form,
      [],
    );
    for (const acrescentar of this.abertas) acrescentar(envio.sala, gravada);
    void this.recurso.recarregar();
  }

  private marcarLidas(pessoa: string, ate: string): Promise<void> {
    return this.api.post(`${this.config.conversa(pessoa)}/lidas`, { ate }, [
      this.recurso,
      this.notificacoes.recurso,
    ]);
  }

  private idNoServidor(envio: Envio<unknown>): string {
    return this.config.prefixo + envio.id;
  }

  private naTela(e: Envio<Rascunho>): MensagemNaTela {
    return {
      id: this.idNoServidor(e),
      minha: true,
      texto: e.dados.texto,
      data: e.data,
      pedidoId: e.dados.pedidoId,
      imagens: e.dados.previas.length ? e.dados.previas : undefined,
      lida: false,
      envio: { id: e.id, estado: e.estado, erro: e.erro },
    };
  }
}
