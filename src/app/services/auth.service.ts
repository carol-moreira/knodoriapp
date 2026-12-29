import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { Injectable, computed, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type { AuthStatus, AuthUser, OnboardingData } from "@/lib/auth";
import { VERSOES, type SituacaoExclusao } from "@/lib/legal";

/** Resposta das rotas /api/auth/* que devolvem a conta. */
interface SessaoResposta {
  user: AuthUser;
  needsOnboarding: boolean;
}

/** Campos do perfil que a própria usuária edita (PATCH /api/auth/perfil). */
export type PerfilEditavel = Partial<
  Pick<AuthUser, "nome" | "username" | "telefone" | "faves" | "wishlistUrl" | "whatsappPagamentos">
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

  async signInWithEmail(email: string, password: string): Promise<void> {
    await this.autenticar("/api/auth/login", { email, password }, "não foi possível entrar.");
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
  async aceitarDocumentos(): Promise<void> {
    const pendentes = this._user()?.aceitesPendentes ?? [];
    await this.autenticar(
      "/api/auth/aceite",
      {
        versoes: Object.fromEntries(pendentes.map((d) => [d, VERSOES[d]])),
        maiorDeIdade: pendentes.includes("TERMOS"),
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

  /** Exclui a própria conta; a sessão termina no servidor e aqui. */
  async excluirConta(senha: string): Promise<void> {
    await this.enviar("/api/auth/excluir", { senha });
    this.limpar();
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

  async signOut(): Promise<void> {
    try {
      await firstValueFrom(this.http.post("/api/auth/logout", {}));
    } catch {
      // Mesmo sem resposta, a sessão local é encerrada
    }
    this.limpar();
  }

  /** Chamado pelo interceptor quando a API responde 401 (sessão vencida ou revogada). */
  sessaoExpirou(): void {
    if (this._user()) this.limpar();
  }

  private async autenticar(url: string, corpo: unknown, padrao: string): Promise<void> {
    try {
      this.aplicar(await firstValueFrom(this.http.post<SessaoResposta>(url, corpo)));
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
