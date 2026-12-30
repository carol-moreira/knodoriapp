import type { HttpInterceptorFn } from "@angular/common/http";
import { HttpErrorResponse } from "@angular/common/http";
import { Injector, inject } from "@angular/core";
import { catchError, throwError } from "rxjs";
import { CABECALHO_CONTEXTO, contextoDe } from "@/lib/auth";
import { AuthService } from "./auth.service";

/**
 * Toda chamada à API leva a conta e a comunidade da tela. Se outra aba trocou de uma ou de outra, o
 * servidor responde 412 e esta aba recomeça no lugar certo, sem gravar nada no lugar errado.
 *
 * Se a API responder 401 (sessão vencida, revogada ou conta suspensa), encerra a sessão local;
 * os guards de rota levam para /login. As rotas /api/auth/* tratam o próprio 401.
 * Um 403 indica que o role pode ter mudado no servidor: relê a sessão, e a tela reage.
 * A leitura inicial da sessão fica de fora: ela roda enquanto o AuthService ainda é criado.
 */
export const sessaoInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith("/api/") || req.url === "/api/auth/me") return next(req);
  const injector = inject(Injector);
  const user = injector.get(AuthService).user();
  const chamada = user
    ? req.clone({ setHeaders: { [CABECALHO_CONTEXTO]: contextoDe(user) } })
    : req;
  return next(chamada).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        const auth = injector.get(AuthService);
        if (err.status === 412) void auth.conferirSessao();
        else if (!req.url.startsWith("/api/auth/")) {
          if (err.status === 401) void auth.conferirSessao();
          if (err.status === 403) void auth.reler();
        }
      }
      return throwError(() => err);
    }),
  );
};
