import type { HttpInterceptorFn } from "@angular/common/http";
import { HttpErrorResponse } from "@angular/common/http";
import { Injector, inject } from "@angular/core";
import { catchError, throwError } from "rxjs";
import { AuthService } from "./auth.service";

/**
 * Se a API responder 401 (sessão vencida, revogada ou conta suspensa), encerra a sessão local;
 * os guards de rota levam para /login. As rotas /api/auth/* tratam o próprio 401.
 * O AuthService é resolvido só no erro: ele mesmo usa HttpClient (evita dependência circular).
 */
export const sessaoInterceptor: HttpInterceptorFn = (req, next) => {
  const injector = inject(Injector);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (
        err instanceof HttpErrorResponse &&
        err.status === 401 &&
        req.url.startsWith("/api/") &&
        !req.url.startsWith("/api/auth/")
      ) {
        injector.get(AuthService).sessaoExpirou();
      }
      return throwError(() => err);
    }),
  );
};
