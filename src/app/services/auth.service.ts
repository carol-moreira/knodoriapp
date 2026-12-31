import type { ComoAbrir } from "@/lib/comunidade-types";
import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import {
  ROTA_INICIO,
  contextoDe,
  type AuthStatus,
  type AuthUser,
  type ContaConectada,
  type OnboardingData,
} from "@/lib/auth";
import { VERSOES, type SituacaoExclusao } from "@/lib/legal";
import { pularProximaAbertura } from "./abertura.service";

/** Resposta das rotas /api/auth/* que devolvem a conta. */
interface SessaoResposta {
  user: AuthUser;
  needsOnboarding: boolean;
}

/** Campos do perfil que a própria usuária edita (PATCH /api/auth/perfil). */
export type PerfilEditavel = Partial<
  Pick<
    AuthUser,
    | "nome"
    | "username"
    | "telefone"
    | "faves"
    | "wishlistUrl"
    | "whatsappPagamentos"
    | "perfilPrivado"
    | "telefoneVisivel"
  >
> & { avatarUrl?: string | null; capaUrl?: string | null };

/** Mensagem do servidor ({ message }) ou um texto padrão. */
export function mensagemDeErro(err: unknown, padrao: string): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return "sem conexão com o servidor. tente novamente.";
    const msg = (err.error as { message?: unknown } | null)?.message;
    if (typeof msg === "string" && msg) return msg;
  }
  return padrao;
}

/**
 * Carrega o app de novo, já com a sessão nova ("/" decide a primeira tela). Nunca resolve: a página
 * vai sair, e quem esperava não deve navegar nem mexer na tela antiga.
 */
function recomecar(destino = "/"): Promise<never> {
  pularProximaAbertura();
  window.location.assign(destino);
  return new Promise(() => undefined);
}

// O "voltar" do navegador pode trazer de volta uma tela guardada de outra conta: recarrega
window.addEventListener("pageshow", (e) => {
  if (e.persisted) window.location.reload();
});

/**
 * Estado global da sessão. A sessão é um cookie HttpOnly emitido pelo Worker
 * (server/auth): o navegador nunca vê o token, e ele vai sozinho em toda chamada a /api.
 */
@Injectable({ providedIn: "root" })
export class AuthService {
  private readonly http = inject(HttpClient);

  private readonly _user = signal<AuthUser | null>(null);
  // Começa em "loading" até GET /api/auth/me responder (guards esperam)
  private readonly _status = signal<AuthStatus>("loading");
  private readonly _needsOnboarding = signal(false);

  readonly user = this._user.asReadonly();
  readonly status = this._status.asReadonly();
  readonly needsOnboarding = this._needsOnboarding.asReadonly();
  readonly isAuthenticated = computed(() => this._status() === "authenticated" && !!this._user());

  /** Id da conta com o cadastro completo (a API só libera dados para ela); null nos outros casos. */
  readonly contaId = computed(() => (this._needsOnboarding() ? null : (this._user()?.id ?? null)));

  /** Conta + comunidade ativa: quando muda, os dados da tela são de outro lugar e recarregam. */
  readonly contexto = computed(() => {
    const user = this._user();
    return user && this.contaId() ? contextoDe(user) : null;
  });

  /** Resolve quando a sessão inicial foi lida (o status saiu de "loading"). */
  readonly pronta: Promise<void> = this.restaurarSessao();

  /** Lê a sessão do cookie (ao abrir o app ou recarregar a página). */
  async restaurarSessao(): Promise<void> {
    try {
      this.aplicar(await firstValueFrom(this.http.get<SessaoResposta>("/api/auth/me")));
    } catch {
      this.limpar();
    }
  }

  /** Relê a sessão com o app aberto (role ou comunidade podem ter mudado no servidor). */
  async reler(): Promise<void> {
    try {
      this.aplicar(await firstValueFrom(this.http.get<SessaoResposta>("/api/auth/me")));
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 401) this.limpar();
    }
  }

  /**
   * A API recusou a sessão desta aba (401) ou avisou que ela é de outra conta ou comunidade (412).
   * Relê a sessão: se mudou de dono, recomeça o app; se não há mais nenhuma, vai para o login.
   */
  conferirSessao(): Promise<void> {
    this.conferindo ??= (async () => {
      const antes = this._user();
      try {
        const r = await firstValueFrom(this.http.get<SessaoResposta>("/api/auth/me"));
        const mudou =
          antes?.id !== r.user.id ||
          (!!antes.comunidadeId && contextoDe(antes) !== contextoDe(r.user));
        // Só a comunidade mudou (em outra aba): segue nela, sem escolher de novo
        if (antes && mudou) await recomecar(antes.id === r.user.id ? ROTA_INICIO : undefined);
        this.aplicar(r);
      } catch (err) {
        // Sem rede ou com o servidor fora, a sessão continua: a próxima chamada confere de novo
        if (err instanceof HttpErrorResponse && err.status === 401) this.limpar();
      } finally {
        this.conferindo = undefined;
      }
    })();
    return this.conferindo;
  }
  private conferindo?: Promise<void>;

  /** `login`: e-mail ou @. */
  async signInWithEmail(login: string, password: string): Promise<void> {
    await this.autenticar(
      "/api/auth/login",
      { email: login, password },
      "não foi possível entrar.",
    );
  }

  // ── Contas conectadas neste aparelho e comunidades da conta ──
  // Trocar recomeça o app do zero: nada da conta ou da comunidade anterior sobra na memória.

  async contas(): Promise<ContaConectada[]> {
    try {
      return await firstValueFrom(this.http.get<ContaConectada[]>("/api/auth/contas"));
    } catch (err) {
      throw new Error(mensagemDeErro(err, "não deu para carregar as contas."));
    }
  }

  async trocarConta(id: string, destino?: string): Promise<void> {
    await this.enviar("/api/auth/contas/trocar", { id });
    await recomecar(destino);
  }

  /** `como`: quem é da equipe abre a comunidade para gerir (EQUIPE) ou para comprar (JOINER). */
  async trocarComunidade(id: string, destino?: string, como?: ComoAbrir): Promise<void> {
    await this.enviar("/api/auth/comunidade", { id, como });
    await recomecar(destino);
  }

  /** Deixa de ser joiner na comunidade. O app recomeça: a que estava aberta pode ser outra agora. */
  async sairDaComunidade(id: string, destino: string): Promise<void> {
    await this.enviar(`/api/club/comunidades/${encodeURIComponent(id)}/sair`, {});
    await recomecar(destino);
  }

  /** Sai de todas as contas conectadas neste aparelho. */
  async sairDeTodas(): Promise<void> {
    await this.enviar("/api/auth/logout/todas", {});
    await recomecar("/login?etapa=entrar");
  }

  /** Cria a conta como JOINER; o servidor já abre a sessão e pede o onboarding. */
  async signUpWithEmail(email: string, password: string): Promise<void> {
    await this.autenticar(
      "/api/auth/register",
      { email, password },
      "não foi possível criar a conta. tente novamente.",
    );
  }

  /**
   * Login com Google: navegação completa para o Worker, que leva ao Google e volta para "/"
   * com a sessão criada (ou para /login?erro=… se algo falhar).
   */
  signInWithGoogle(): void {
    pularProximaAbertura();
    window.location.assign("/api/auth/google");
  }

  async completeOnboarding(data: OnboardingData): Promise<void> {
    try {
      this.aplicar(
        await firstValueFrom(this.http.patch<SessaoResposta>("/api/auth/onboarding", data)),
      );
    } catch (err) {
      throw new Error(mensagemDeErro(err, "erro ao salvar perfil. tente novamente."));
    }
  }

  /** Cria a senha (conta só com Google) ou troca a existente, que exige a atual. */
  async salvarSenha(novaSenha: string, senhaAtual?: string): Promise<void> {
    try {
      this.aplicar(
        await firstValueFrom(
          this.http.post<SessaoResposta>("/api/auth/senha", { novaSenha, senhaAtual }),
        ),
      );
    } catch (err) {
      throw new Error(mensagemDeErro(err, "erro ao salvar a senha. tente novamente."));
    }
  }

  /** Aceita a versão em vigor dos documentos pendentes (a tela só envia com tudo marcado). */
  async aceitarDocumentos(nascimento?: string): Promise<void> {
    const pendentes = this._user()?.aceitesPendentes ?? [];
    await this.autenticar(
      "/api/auth/aceite",
      {
        versoes: Object.fromEntries(pendentes.map((d) => [d, VERSOES[d]])),
        nascimento: nascimento || undefined,
      },
      "não deu para salvar. tente novamente.",
    );
  }

  /** Arquivo JSON com os dados da própria conta. */
  async baixarDados(): Promise<Blob> {
    try {
      return await firstValueFrom(this.http.get("/api/auth/dados", { responseType: "blob" }));
    } catch (err) {
      // Com responseType blob, a mensagem de erro também chega como Blob
      const limite = err instanceof HttpErrorResponse && err.status === 429;
      throw new Error(
        limite
          ? "você já baixou seus dados há pouco. tente de novo mais tarde."
          : "não deu para baixar. tente novamente.",
      );
    }
  }

  async situacaoExclusao(): Promise<SituacaoExclusao> {
    try {
      return await firstValueFrom(this.http.get<SituacaoExclusao>("/api/auth/exclusao"));
    } catch (err) {
      throw new Error(mensagemDeErro(err, "não deu certo. tente novamente."));
    }
  }

  /** Pede a exclusão: os dados são apagados em DIAS_EXCLUSAO dias (`user.exclusaoEm`). */
  async pedirExclusao(senha: string): Promise<void> {
    await this.autenticar(
      "/api/auth/excluir",
      { senha },
      "não deu para pedir a exclusão. tente novamente.",
    );
  }

  async cancelarExclusao(): Promise<void> {
    try {
      this.aplicar(await firstValueFrom(this.http.delete<SessaoResposta>("/api/auth/excluir")));
    } catch (err) {
      throw new Error(mensagemDeErro(err, "não deu para cancelar. tente novamente."));
    }
  }

  /** Pede o link de recuperação. A resposta é a mesma para e-mail sem conta. */
  pedirNovaSenha(email: string): Promise<void> {
    return this.enviar("/api/auth/senha/esqueci", { email });
  }

  /** Troca a senha com o token do link; todas as sessões da conta caem. */
  async redefinirSenha(token: string, novaSenha: string): Promise<void> {
    await this.enviar("/api/auth/senha/redefinir", { token, novaSenha });
    await this.reler();
  }

  private async enviar(url: string, corpo: unknown): Promise<void> {
    try {
      await firstValueFrom(this.http.post(url, corpo));
    } catch (err) {
      throw new Error(mensagemDeErro(err, "não deu certo. tente novamente."));
    }
  }

  /** Salva o perfil no servidor e atualiza a sessão com o que foi gravado. */
  async salvarPerfil(dados: PerfilEditavel): Promise<void> {
    try {
      this.aplicar(
        await firstValueFrom(this.http.patch<SessaoResposta>("/api/auth/perfil", dados)),
      );
    } catch (err) {
      throw new Error(mensagemDeErro(err, "erro ao salvar o perfil. tente novamente."));
    }
  }

  /** Ajuste local da sessão (ex.: nome da comunidade renomeada). Não grava o perfil. */
  updateUser(data: Partial<AuthUser>): void {
    this._user.update((prev) => (prev ? { ...prev, ...data } : null));
  }

  /** Sai só da conta em uso. Com outra conectada no aparelho, o app recomeça nela. */
  async signOut(): Promise<void> {
    try {
      const r = await firstValueFrom(
        this.http.post<{ outraConta: boolean }>("/api/auth/logout", {}),
      );
      if (r.outraConta) await recomecar();
    } catch {
      // Mesmo sem resposta, a sessão local é encerrada
    }
    this.limpar();
  }

  private async autenticar(url: string, corpo: unknown, padrao: string): Promise<void> {
    try {
      const antes = this._user();
      const r = await firstValueFrom(this.http.post<SessaoResposta>(url, corpo));
      // Adicionou uma conta com outra aberta
      if (antes && antes.id !== r.user.id) await recomecar();
      this.aplicar(r);
    } catch (err) {
      throw new Error(mensagemDeErro(err, padrao));
    }
  }

  private aplicar({ user, needsOnboarding }: SessaoResposta): void {
    this._user.set(user);
    this._needsOnboarding.set(needsOnboarding);
    this._status.set("authenticated");
  }

  private limpar(): void {
    this._user.set(null);
    this._needsOnboarding.set(false);
    this._status.set("unauthenticated");
  }
}
