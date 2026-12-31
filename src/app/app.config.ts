import { provideHttpClient, withFetch, withInterceptors } from "@angular/common/http";
import {
  ErrorHandler,
  inject,
  provideZonelessChangeDetection,
  type ApplicationConfig,
} from "@angular/core";
import {
  TitleStrategy,
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withNavigationErrorHandler,
} from "@angular/router";
import { routes } from "./app.routes";
import { AppErrorHandler, AppErrorService } from "./services/app-error.service";
import { SeoTitleStrategy } from "./services/seo-title.strategy";
import { sessaoInterceptor } from "./services/sessao.interceptor";

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideHttpClient(withFetch(), withInterceptors([sessaoInterceptor])),
    provideRouter(
      routes,
      // Inputs dos componentes de rota recebem os valores de `data` (mocks) e params
      withComponentInputBinding(),
      // scrollRestoration: true do TanStack Router
      withInMemoryScrolling({
        scrollPositionRestoration: "enabled",
        anchorScrolling: "enabled",
      }),
      withNavigationErrorHandler((e) => {
        inject(AppErrorService).destino = e.url;
      }),
    ),
    { provide: TitleStrategy, useClass: SeoTitleStrategy },
    { provide: ErrorHandler, useClass: AppErrorHandler },
  ],
};
