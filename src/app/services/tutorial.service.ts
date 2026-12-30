import { HttpClient } from "@angular/common/http";
import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { NavigationEnd, Router } from "@angular/router";
import { firstValueFrom } from "rxjs";
import { ROTA_INICIO, type UserRole } from "@/lib/auth";
import { TUTORIAL, type PassoTutorial, type ProgressoTutorial } from "@/lib/tutorial";
import { AuthService } from "./auth.service";
import { ComunidadeService } from "./comunidade.service";

interface PassoEmTela extends PassoTutorial {
  assunto: string;
}

interface Execucao {
  conta: string;
  role: UserRole;
  passos: PassoEmTela[];
  indice: number;
  /** O tutorial inteiro guarda onde parou; um assunto avulso não mexe nisso. */
  inteiro: boolean;
  /** Tela de onde ele foi aberto, para voltar no fim. */
  origem: string;
}

const NOVO: ProgressoTutorial = { vistos: [], passo: null };
const caminho = (url: string) => url.split(/[?#]/)[0];

/** Tutorial guiado: qual passo está na tela e o que a conta já viu (gravado no servidor). */
@Injectable({ providedIn: "root" })
export class TutorialService {
  private readonly auth = inject(AuthService);
  private readonly comunidade = inject(ComunidadeService);
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly execucao = signal<Execucao | null>(null);
  private navegando = false;
  private gravacao: Promise<unknown> = Promise.resolve();

  readonly passo = computed(() => {
    const e = this.execucao();
    return e ? e.passos[e.indice] : null;
  });
  readonly numero = computed(() => (this.execucao()?.indice ?? 0) + 1);
  readonly total = computed(() => this.execucao()?.passos.length ?? 0);

  readonly assuntos = computed(() => {
    const role = this.auth.user()?.role;
    return role ? TUTORIAL[role] : [];
  });
  readonly progresso = computed(() => this.auth.user()?.tutorial ?? NOVO);
  /** O tutorial inteiro foi interrompido e dá para continuar. */
  readonly interrompido = computed(() => !this.passo() && !!this.progresso().passo);

  private readonly url = signal(caminho(this.router.url));

  constructor() {
    this.router.events.subscribe((e) => {
      if (!(e instanceof NavigationEnd)) return;
      this.url.set(caminho(e.urlAfterRedirects));
      // Saiu por fora (voltar do navegador, push): para e fica salvo
      const passo = this.passo();
      if (passo && !this.navegando && this.url() !== passo.rota) this.parar();
    });

    // Abre uma vez, na primeira chegada ao início depois do cadastro
    effect(() => {
      const user = this.auth.user();
      if (!this.auth.contaId() || !user || user.tutorial || this.execucao()) return;
      if (this.url() !== ROTA_INICIO) return;
      if (user.role === "JOINER") {
        // Quem pediu uma comunidade espera a resposta: se virar GOM, vê o tutorial de GOM
        const cadastro = this.comunidade.recursoCadastro;
        if (cadastro.estado() !== "pronto" || cadastro.valor()?.status === "PENDENTE") return;
      }
      untracked(() => void this.abrir());
    });

    // A conta saiu ou mudou de role no meio do tutorial
    effect(() => {
      const e = this.execucao();
      if (e && (this.auth.contaId() !== e.conta || this.auth.user()?.role !== e.role)) {
        this.execucao.set(null);
      }
    });
  }

  /** Do começo: tudo, ou só um assunto. */
  abrir(assunto?: string): Promise<void> {
    return this.iniciar(assunto, 0);
  }

  /** Continua o tutorial inteiro de onde parou (do começo, se o passo não existe mais). */
  retomar(): Promise<void> {
    const parou = this.progresso().passo;
    const i = this.passosDe().findIndex((p) => p.id === parou);
    return this.iniciar(undefined, Math.max(0, i));
  }

  async proximo(): Promise<void> {
    const e = this.execucao();
    if (!e || this.navegando) return;
    const atual = e.passos[e.indice];
    const seguinte = e.passos[e.indice + 1];
    const visto = atual.assunto === seguinte?.assunto ? [] : [atual.assunto];
    if (seguinte) return this.irPara(e, e.indice + 1, visto);
    this.execucao.set(null);
    this.salvar(e, visto, null);
    await this.router.navigateByUrl(e.origem);
  }

  async voltar(): Promise<void> {
    const e = this.execucao();
    if (e && e.indice > 0 && !this.navegando) await this.irPara(e, e.indice - 1, []);
  }

  /** Fecha onde está. O passo já ficou salvo. */
  parar(): void {
    this.execucao.set(null);
  }

  private passosDe(assunto?: string): PassoEmTela[] {
    return this.assuntos()
      .filter((a) => !assunto || a.id === assunto)
      .flatMap((a) => a.passos.map((p) => ({ ...p, assunto: a.id })));
  }

  private async iniciar(assunto: string | undefined, indice: number): Promise<void> {
    const user = this.auth.user();
    const passos = this.passosDe(assunto);
    if (!user || !passos.length || this.navegando) return;
    await this.irPara(
      {
        conta: user.id,
        role: user.role,
        passos,
        indice,
        inteiro: !assunto,
        origem: this.router.url,
      },
      indice,
      [],
    );
  }

  private async irPara(e: Execucao, indice: number, vistos: string[]): Promise<void> {
    const { id, rota } = e.passos[indice];
    if (caminho(this.router.url) !== rota) {
      this.navegando = true;
      try {
        // Só a primeira troca de tela entra no histórico: "voltar" sai do tutorial de uma vez
        const ok = await this.router.navigateByUrl(rota, { replaceUrl: !!this.execucao() });
        if (!ok) return;
      } finally {
        this.navegando = false;
      }
    }
    // A conta pode ter saído durante a navegação
    if (this.auth.contaId() !== e.conta) return;
    this.execucao.set({ ...e, indice });
    this.salvar(e, vistos, id);
  }

  /** Grava em ordem. Uma falha não interrompe o tutorial: o próximo passo grava de novo. */
  private salvar(e: Execucao, vistos: string[], passo: string | null): void {
    const antes = this.progresso();
    this.auth.updateUser({
      tutorial: {
        vistos: [...new Set([...antes.vistos, ...vistos])],
        passo: e.inteiro ? passo : antes.passo,
      },
    });
    const corpo = { role: e.role, vistos, ...(e.inteiro ? { passo } : {}) };
    this.gravacao = this.gravacao.then(() =>
      firstValueFrom(this.http.put("/api/auth/tutorial", corpo)).catch(() => undefined),
    );
  }
}
