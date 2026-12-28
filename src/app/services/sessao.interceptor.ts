import type { HttpInterceptorFn } from "@angular/common/http";
import { HttpErrorResponse } from "@angular/common/http";
import { Injector, inject } from "@angular/core";
import { catchError, throwError } from "rxjs";
import { AuthService } from "./auth.service";

/**
 * Se a API responder 401 (sessão vencida, revogada ou conta suspensa), encerra a sessão local;
 * os guards de rota levam para /login. As rotas /api/auth/* tratam o próprio 401.
 * Um 403 indica que o role pode ter mudado no servidor: relê a sessão, e a tela reage.
 * O AuthService é resolvido só no erro: ele mesmo usa HttpClient (evita dependência circular).
 */
export const sessaoInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (
        err instanceof HttpErrorResponse &&
        req.url.startsWith("/api/") &&
        !req.url.startsWith("/api/auth/")
      ) {
        if (err.status === 401) injector.get(AuthService).sessaoExpirou();
        if (err.status === 403) void injector.get(AuthService).reler();
      }
      return throwError(() => err);
    }),
  );
};
