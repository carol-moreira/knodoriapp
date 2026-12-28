import { Injectable, effect, inject, signal, untracked } from "@angular/core";
import { ApiService } from "./api.service";
import { AuthService } from "./auth.service";

/** Conta que ligou o push neste aparelho: outra que entrar aqui precisa ligar o dela. */
const CHAVE_CONTA = "knodori-push";
const SW = "/push-sw.js";

/**
 * INSTALAR: iPhone/iPad só tem push com o app na tela de início.
 * BLOQUEADO: a permissão foi negada no navegador, e só lá dá para liberar.
 */
export type EstadoPush =
  "CARREGANDO" | "INDISPONIVEL" | "INSTALAR" | "BLOQUEADO" | "DESLIGADO" | "LIGADO";

/** Notificações push deste aparelho. A inscrição vale enquanto a sessão existir. */
@Injectable({ providedIn: "root" })
export class PushService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  private readonly _estado = signal<EstadoPush>("CARREGANDO");
  readonly estado = this._estado.asReadonly();

  private chave: string | null = null;

  constructor() {
    // Ao entrar (ou reabrir o app), religa a inscrição deste aparelho à sessão atual
    effect(() => {
      const conta = this.auth.contaId();
      untracked(() => void this.verificar(conta));
    });
  }

  private async verificar(conta: string | null): Promise<void> {
    this._estado.set("CARREGANDO");
    if (!conta) return;
    let estado: EstadoPush;
    try {
      estado = await this.descobrir(conta);
    } catch (e) {
      console.error("push", e);
      estado = "INDISPONIVEL";
    }
    if (this.auth.contaId() === conta) this._estado.set(estado);
  }

  private async descobrir(conta: string): Promise<EstadoPush> {
    if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
      return precisaInstalar() ? "INSTALAR" : "INDISPONIVEL";
    }
    this.chave = (await this.api.get<{ chave: string | null }>("/api/push/chave")).chave;
    if (!this.chave) return "INDISPONIVEL";
    if (Notification.permission === "denied") return "BLOQUEADO";
    if (Notification.permission !== "granted" || lerConta() !== conta) return "DESLIGADO";
    const reg = await navigator.serviceWorker.getRegistration(SW);
    const inscricao = await reg?.pushManager.getSubscription();
    if (!inscricao) return "DESLIGADO";
    await this.registrar(inscricao);
    return "LIGADO";
  }

  /** Chame num clique: o navegador só mostra o pedido de permissão assim. */
  async ligar(): Promise<void> {
    const conta = this.auth.contaId();
    if (!conta || !this.chave) return;
    const permissao = await Notification.requestPermission();
    if (permissao !== "granted") {
      this._estado.set(permissao === "denied" ? "BLOQUEADO" : "DESLIGADO");
      return;
    }
    await navigator.serviceWorker.register(SW);
    const { pushManager } = await navigator.serviceWorker.ready;
    const opcoes = { userVisibleOnly: true, applicationServerKey: this.chave };
    let inscricao: PushSubscription;
    try {
      inscricao = await pushManager.subscribe(opcoes);
    } catch {
      // Sobrou uma inscrição feita com outra chave do servidor
      await (await pushManager.getSubscription())?.unsubscribe();
      inscricao = await pushManager.subscribe(opcoes);
    }
    await this.registrar(inscricao);
    gravarConta(conta);
    this._estado.set("LIGADO");
  }

  async desligar(): Promise<void> {
    const reg = await navigator.serviceWorker.getRegistration(SW);
    const inscricao = await reg?.pushManager.getSubscription();
    if (inscricao) {
      await this.api.post("/api/push/cancelar", { endpoint: inscricao.endpoint }, []);
      await inscricao.unsubscribe();
    }
    gravarConta(null);
    this._estado.set("DESLIGADO");
  }

  private registrar(i: PushSubscription): Promise<void> {
    const { keys } = i.toJSON();
    return this.api.post(
      "/api/push/inscricao",
      { endpoint: i.endpoint, p256dh: keys?.["p256dh"], auth: keys?.["auth"] },
      [],
    );
  }
}

function precisaInstalar(): boolean {
  const iOS =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return iOS && !matchMedia("(display-mode: standalone)").matches;
}

function lerConta(): string | null {
  try {
    return localStorage.getItem(CHAVE_CONTA);
  } catch {
    return null;
  }
}

function gravarConta(id: string | null): void {
  try {
    if (id) localStorage.setItem(CHAVE_CONTA, id);
    else localStorage.removeItem(CHAVE_CONTA);
  } catch {
    // storage bloqueado: vale só até recarregar
  }
}
