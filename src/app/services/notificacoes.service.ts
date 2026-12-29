import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import {
  CATEGORIA_DO_TIPO,
  type FiltroNotificacao,
  type Notificacao,
} from "@/lib/notificacoes-types";
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";

const FEEDBACK_KEY = "knodori-notif-feedback";

/** Notificações in-app do usuário logado (central no header). */
@Injectable({ providedIn: "root" })
export class NotificacoesService {
  private readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);

  readonly recurso = this.api.recurso<Notificacao[]>("/api/notificacoes", [], {
    roles: ["ADMIN", "GOM", "JOINER"],
    intervaloMs: 30_000,
  });
  /** Notificações da conta logada, mais recentes primeiro. */
  readonly minhas = this.recurso.valor;

  /** Som + vibração quando chega notificação nova (preferência do aparelho). */
  readonly feedbackAtivo = signal(lerPreferencia());

  readonly naoLidas = computed(() => this.minhas().filter((n) => !n.readAt).length);

  /** Não lidas por aba da central. */
  readonly naoLidasPorFiltro = computed(() => {
    const c: Record<FiltroNotificacao, number> = {
      TODAS: 0,
      CLAIMS: 0,
      PACOTES: 0,
      CEGS: 0,
      FINANCEIRO: 0,
    };
    for (const n of this.minhas()) {
      if (n.readAt) continue;
      c.TODAS++;
      const cat = CATEGORIA_DO_TIPO[n.type];
      if (cat !== "GERAL") c[cat]++;
    }
    return c;
  });

  constructor() {
    // Feedback sutil só para notificações que chegam durante a sessão (não no login)
    let conta: string | null = null;
    const vistas = new Set<string>();
    effect(() => {
      const id = this.auth.contaId();
      const pronto = this.recurso.estado() === "pronto";
      const lista = this.minhas();
      untracked(() => {
        if (!id || !pronto) {
          conta = null;
          return;
        }
        // A primeira lista da conta é só a referência
        const novas = id === conta ? lista.filter((n) => !n.readAt && !vistas.has(n.id)) : [];
        if (id !== conta) vistas.clear();
        conta = id;
        for (const n of lista) vistas.add(n.id);
        if (novas.length > 0 && this.feedbackAtivo()) tocarFeedback();
      });
    });
  }

  filtrar(filtro: FiltroNotificacao): Notificacao[] {
    const lista = this.minhas();
    return filtro === "TODAS" ? lista : lista.filter((n) => CATEGORIA_DO_TIPO[n.type] === filtro);
  }

  marcarLida(id: string): Promise<void> {
    return this.ler(this.minhas().filter((n) => n.id === id && !n.readAt));
  }

  /** Marca como lidas as notificações do filtro (padrão: todas). */
  marcarTodasLidas(filtro: FiltroNotificacao = "TODAS"): Promise<void> {
    return this.ler(this.filtrar(filtro).filter((n) => !n.readAt));
  }

  /** Remove as já lidas do filtro (padrão: todas). */
  limparLidas(filtro: FiltroNotificacao = "TODAS"): Promise<void> {
    const ids = new Set(
      this.filtrar(filtro)
        .filter((n) => n.readAt)
        .map((n) => n.id),
    );
    return this.mudar("limpar", ids, (lista) => lista.filter((n) => !ids.has(n.id)));
  }

  private ler(novas: Notificacao[]): Promise<void> {
    const ids = new Set(novas.map((n) => n.id));
    const readAt = new Date().toISOString();
    return this.mudar("lidas", ids, (lista) =>
      lista.map((n) => (ids.has(n.id) ? { ...n, readAt } : n)),
    );
  }

  /** Muda na hora; se a API falhar, a lista do servidor volta para a tela. */
  private async mudar(
    acao: "lidas" | "limpar",
    ids: Set<string>,
    ajuste: (lista: Notificacao[]) => Notificacao[],
  ): Promise<void> {
    if (ids.size === 0) return;
    this.recurso.ajustar(ajuste);
    try {
      await this.api.post(`/api/notificacoes/${acao}`, { ids: [...ids] }, [this.recurso]);
    } catch (e) {
      await this.recurso.recarregar();
      throw e;
    }
  }

  alternarFeedback(): void {
    const ativo = !this.feedbackAtivo();
    this.feedbackAtivo.set(ativo);
    try {
      localStorage.setItem(FEEDBACK_KEY, ativo ? "1" : "0");
    } catch {
      // storage bloqueado — vale só nesta sessão
    }
    if (ativo) tocarFeedback();
  }
}

function lerPreferencia(): boolean {
  try {
    return localStorage.getItem(FEEDBACK_KEY) !== "0";
  } catch {
    return true;
  }
}

let audio: AudioContext | null = null;

/** Vibração curta + "plim" baixinho. Navegadores sem suporte (ou sem gesto ainda) ignoram. */
function tocarFeedback(): void {
  try {
    navigator.vibrate?.([12, 60, 12]);
  } catch {
    // sem vibração (desktop, iOS)
  }
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(1320, t + 0.12);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain).connect(audio.destination);
    osc.start(t);
    osc.stop(t + 0.24);
  } catch {
    // autoplay bloqueado até o primeiro toque na página
  }
}
