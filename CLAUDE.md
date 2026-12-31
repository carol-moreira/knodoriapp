# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # ng serve (:4200) + wrangler dev (:8787) juntos; /api é proxied para o Worker
npm run dev:web      # Só o Angular (as chamadas a /api falham sem o Worker)
npm run dev:api      # Só o Worker (wrangler dev)
npm run build        # Build de produção do Angular → dist/knodori/browser
npm run build:dev    # Build de desenvolvimento (source maps, sem otimização)
npm run preview      # Build de produção + wrangler dev servindo o resultado
npm run deploy       # Build + wrangler deploy (Cloudflare Workers)
npm run lint         # ESLint (typescript-eslint + angular-eslint, templates incluídos)
npm run vapid        # Gera as chaves do push (uma vez só; ver docs/guia-de-uso-e-testes.pdf, anexo A)
npm run icones       # Regenera os ícones do Dinkie Icons (lista em scripts/gerar-icones.mjs)
npm run format       # Prettier (write mode; templates .html usam o parser "angular")
```

No test runner is configured. There are no unit or integration tests in the project. The user guide and manual test script (dev and prod) is [docs/guia-de-uso-e-testes.pdf](docs/guia-de-uso-e-testes.pdf); the database, backup, security and LGPD notes are in [docs/banco-de-dados.pdf](docs/banco-de-dados.pdf). Their texts are in [docs/fontes/](docs/fontes/) (Markdown): change them there and generate the PDFs again when a screen, table or rule they describe changes.

## Architecture

**KNODORI** is a K-pop group-order (CEG) community management app built with **Angular 20** (standalone components, Signals, zoneless change detection, new control flow) + **Tailwind CSS v4**. Deployment target is **Cloudflare Workers**: the Angular build is served as static assets with SPA fallback, and a small Worker in [server/worker.ts](server/worker.ts) handles `/api/*`.

Hard rules for this codebase:

- **Standalone only** — there are no `NgModule`s / `.module.ts` files.
- **Signals for state** — `signal`, `computed`, `effect`, `linkedSignal`, `input()`, `output()`. No RxJS state stores.
- **New control flow only** — `@if`, `@for` (with `track`), `@switch`. Never `*ngIf` / `*ngFor` / `*ngTemplateOutlet`.
- **One component = `.ts` + `.html` + `.scss`** (no inline templates).

### Layout do projeto

```
src/
  main.ts, index.html, styles.css      # bootstrap + estilos globais (Tailwind + design system)
  app/
    app.ts|html|scss, app.config.ts, app.routes.ts
    lib/          # tipos e helpers puros (gom-types, admin-types, pricing, auth, utils)
    services/     # estado global com Signals (auth, theme, pricing, erro, título/SEO)
    shared/       # primitivas: IconeSolidoDirective, DialogComponent, NumberValueDirective, spinner…
    components/   # componentes de UI por domínio (auth, gom, joiner, admin, dashboards, layout…)
    pages/        # componentes de rota com lógica própria (redirects, guard, fila, financeiro, 404)
server/
  worker.ts, rotas.ts, http.ts         # entrada, tabela de rotas com roles, utilitários HTTP
  auth/, cegs.ts, pricing-engine.ts    # um arquivo por domínio (server-only)
```

Path alias `@/*` → `src/app/*`.

### Auth & RBAC

Real login, run by the Worker ([server/auth/](server/auth/)); the browser never sees the session token.

- **E-mail + senha**: `POST /api/auth/register` (always creates a `JOINER`; password needs 8+ chars with letters and numbers) and `POST /api/auth/login` (the `email` field takes the e-mail or the **current** @, any case, "@" optional). Passwords are PBKDF2-SHA256 (WebCrypto, 100k iterations, stored as `pbkdf2_sha256$iter$salt$hash`) in `users.password_hash`. Wrong passwords are rate limited per account (`login:<id>`, one limit for e-mail and @) and per IP (`tentativas_login`), and an unknown login costs the same time as a wrong password.
- **Google**: `GET /api/auth/google` → Google (authorization code + PKCE S256 + `state` + `nonce`) → `GET /api/auth/google/callback`, which validates the ID token claims and links by `google_sub`, then by verified e-mail, or creates a JOINER. Linking Google to an account whose e-mail was never verified **drops that account's password and sessions** (prevents pre-registering someone else's e-mail).
- **Sessão**: random token in an HttpOnly `SameSite=Lax` cookie (`__Host-knodori_sessao` on HTTPS, `knodori_sessao` on http dev); table `sessoes` stores only its SHA-256. 30 days, sliding. `lerSessao()` returns `null` for expired sessions or `SUSPENSO` accounts. Mutating `/api/*` requests from another origin are refused (`origemPermitida` in [server/http.ts](server/http.ts)).
- **Várias contas no aparelho** (up to `MAX_CONTAS`): a second HttpOnly cookie (`knodori_contas`) holds the tokens of the other connected accounts; each has its own session. The accounts are unrelated registrations (the link is only this cookie): never store or show one account's data in another. Signing in with a session open adds the account. `GET /api/auth/contas`, `POST /api/auth/contas/trocar`, `POST /api/auth/logout` (only the current one; the next connected account takes over, and the photo menu asks before when there is one), `POST /api/auth/logout/todas`. On the client every switch goes through `recomecar()` (full page load), so nothing from the previous account stays in memory.
- **Contexto da aba**: every `/api` call sends `x-knodori-contexto` (`contextoDe(user)`: account + active community + role); the server answers 412 when it isn't the session's (another tab switched) and `AuthService.conferirSessao()` restarts the app. New `/api/auth` routes are checked too unless listed in `SEM_CONTEXTO`.
- **Troca de @**: one change every `DIAS_TROCA_USERNAME` (30, in `lib/auth.ts`); onboarding doesn't count, same @ or case-only changes are free. The rule and the reservation of old @s (`username_historico.de`, reserved to the account that used them) are checked inside the UPDATE in `salvarPerfil`. `AuthUser.usernameLiberadoEm` tells the owner when the next change is allowed. `PATCH /api/auth/onboarding` works only once.
- **Role**: it belongs to the community the person has open, not to the account. The same login can be joiner in one community, admin in another and dona of a third. **The dona is never a joiner in her own community** (no row in `comunidade_joiners`, one entry in the photo menu, no JOINER notices): `comunidadesDaJoiner` leaves it out. The team links free items to itself with "atrelar a mim" on `/itens` and in the CEG panel ([server/itens-da-equipe.ts](server/itens-da-equipe.ts): confirmed claim at once, refused when someone is in the queue; "devolver" frees it). The dona's item is born `PAGO` and stays out of the received sum; an admin's follows the usual payment and envio, so an admin with items there gets a second entry, opened as joiner (`ComoAbrir` = `EQUIPE` or `JOINER`, per session in `sessoes.como_joiner`; without `como`, `POST /api/auth/comunidade` opens the team side). `AuthUser.role` / `papel` / `comunidadeId` come from the active community (`sessoes.comunidade_id`, checked on every request in [usuario.ts](server/auth/usuario.ts): `equipeSql` + `comunidadeJoinerSql` give the candidates and `ativaDe()` keeps the one chosen in the session, or else the last used, `ultimo_acesso`). `users.role` in the database only says `ADMIN` (platform admin, no communities) or whether the account may run teams (`GOM`): in SQL never use `role = 'JOINER'` to find who can buy, use `comunidade_joiners` and `role <> 'ADMIN'`. Teams are in `comunidade_membros` (`equipesDaConta`), joiners in `comunidade_joiners`. Every joiner list (`comunidadeAtiva(user)`) shows only the open community; switching is in the photo menu. A joiner can also open a community she left while she has purchases, envios or a conversation there (`comunidadesDaJoiner`), but not buy in it (`comunidadeDaJoiner` returns null). Never list data across communities.
- All routes with their role are declared with `rota(...)` in `server/*.ts`.
- Other routes: `GET /api/auth/me`, `POST /api/auth/logout`, `PATCH /api/auth/onboarding`, `PATCH /api/auth/perfil`. Every other `/api` route is declared with `rota(method, path, roles, handler)` in the table of its domain ([server/rotas.ts](server/rotas.ts)), listed in `ROTAS` in [worker.ts](server/worker.ts): `despachar()` answers 401/403 (`exigirRole`) before the handler, which gets `ctx.user` / `ctx.params` and must filter by owner or community (`comunidadeDaSessao(user)`), throwing `naoEncontrado()` (404) for someone else's record. Bodies go through `corpo(request, zodSchema)`; throw `ErroHttp(status, message)` for errors.
- Env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (secret), `APP_URL` (dev only: `http://localhost:4200`). See [.dev.vars.example](.dev.vars.example). Local test data: [mocks/](mocks/) (`npm run mocks`).

Client: [AuthService](src/app/services/auth.service.ts) starts in `status: "loading"`, restores the session with `GET /api/auth/me`, and exposes `user`, `status`, `needsOnboarding`, `signInWithEmail`, `signUpWithEmail`, `signInWithGoogle` (full-page redirect), `completeOnboarding`, `salvarPerfil` (persists), `updateUser` (local only), `signOut`. [sessaoInterceptor](src/app/services/sessao.interceptor.ts) clears the session on any 401 outside `/api/auth/*`. Pure types/helpers (`AuthUser`, `UserRole`, `ROTA_INICIO`, `isValidEmail`, `getPasswordStrength`) live in [src/app/lib/auth.ts](src/app/lib/auth.ts). E-mail verification on sign-up is not built.

**Tela de login** ([auth-screen](src/app/components/auth/auth-screen/auth-screen.component.ts)): abertura (name alone, 1.6 s) → boas-vindas (logo + name) → form. The first two are a black cover over the form that leaves upwards on touch (swipe from bottom to top) or to the right with a mouse (arrow button). The form step is in the URL: `/login?etapa=entrar` (links that should skip the intro use it; `?erro=` from Google skips it too). `/` shows the same name through `<app-splash>` while the session loads. The cover is `CapaAberturaComponent`, also used by `/onboarding`: whoever opens the app with the sign-up or the terms pending sees the intro first and the step only after pulling it away. `AberturaService.vista` says it was already seen since the app opened; `pularProximaAbertura()` carries that over a page load that continues the same visit (Google, account switch). The cover has a gray star rain (`<app-star-rain>`, made for black backgrounds), meteors and a cat that blinks (`gato-olhos.webp` is the mask with the shape of the eyes; redo it if the cat drawing changes). `--largura-nome` in `styles.css` sizes everything. Assets: `nome-branco.svg`, `gato-branco.webp` in `public/images/init/`.

**Escolha de acesso** (`/acesso`, `ROTA_ACESSO`, [acesso.page](src/app/pages/acesso/acesso.page.ts)): the screen before the dashboard, for every role. Opening the app at `/`, signing in, finishing the onboarding and switching accounts all land there, never straight in a community: the person picks a community and the side of it (`ComunidadeService.acessos`, also used by the photo menu), the administration (platform admin), the dori.club or another account of the device. Full page, neutral look. Whatever says where to go skips it: direct URLs, notices (`/abrir`) and switching community in the photo menu (always pass `ROTA_INICIO` to `trocarComunidade`). Links back to the dashboard use `/inicio`, not `/`.

**Recuperação de senha**: `/esqueci-senha` → `POST /api/auth/senha/esqueci` (same answer whether or not the account exists; the e-mail goes out in `waitUntil`) → link `/redefinir-senha#token=…` → `POST /api/auth/senha/redefinir` ([server/auth/recuperacao.ts](server/auth/recuperacao.ts)). `senha_tokens` stores only the SHA-256; single use, 1 hour; resetting ends every session and marks the e-mail as verified. E-mails go through Resend ([server/email.ts](server/email.ts)); with no key, only local dev works (link printed in the Worker's terminal). All external services are set up in [docs/guia-de-uso-e-testes.pdf](docs/guia-de-uso-e-testes.pdf) (annex A).

### Routing

Routes are declared in [src/app/app.routes.ts](src/app/app.routes.ts) (Angular Router via `provideRouter` in [app.config.ts](src/app/app.config.ts)), all lazy (`loadComponent`).

- `title` + `data.seo` set `<title>` and meta tags through `SeoTitleStrategy`.
- Query params reach component inputs via `withComponentInputBinding()` (e.g. `/mensagens?com=`, `/envios?pedido=`).
- **Paths never contain the role.** `area(roles, children)` declares the routes of a role; the same path may exist in several areas (`/inicio`, `/cegs`, `/claims`, `/envios`, `/financeiro`, `/mensagens`) and `canMatch: paraRoles(...)` ([acesso.guard.ts](src/app/services/acesso.guard.ts)) picks the component. It waits for the initial session (`AuthService.pronta`): no session → `/login`, pending onboarding → `/onboarding`, other role → the route doesn't match and falls through to the 404 page.
- `canMatch` doesn't re-run by itself, so every area has [RoleGuardPage](src/app/pages/role-guard/role-guard.page.ts) as layout: it reacts to the auth signals (session dropped, role changed). A 401 from the API ends the session and a 403 re-reads it (`sessaoInterceptor`).
- Old URLs (`/gom/...`, `/joiner/...`, `/admin/...`) redirect to the new ones through `antiga()`, keeping query params.
- Guards are only UX. Data is protected by the Worker.
- Navigation per role is defined in `NAV_BY_ROLE` inside [layout.component.ts](src/app/components/layout/layout.component.ts). Index routes use `exact: true` to avoid active-state collision with sub-routes.
- Mobile-first shell (the app is mostly used on phones). `NAV_BY_ROLE` items without `grupo` are the ones in evidence (dashboard, financeiro, claims and CEGs for GOM and joiner); the rest goes to the "menu" button (hamburger), grouped by `grupo`, with each item's counter and their sum on the button. Below `lg` the header shows only logo + page title + actions, and the evidence items + menu are a fixed bottom bar (`curto` = short label; the menu opens a bottom sheet); from `lg` up they sit in the header (the menu is a dropdown). ADMIN has only evidence items, so no menu. The photo menu is `MenuContaComponent`: every settings screen (`CONFIGURACOES`: `/ajustes` for GOM, `/configuracoes` for ADMIN, `/preferencias` for all) is linked there and only there, not in the nav or the profile; the communities (GOM and joiner), the connected accounts, colors and light/dark live there (applied at once, menu stays open through `appItemMenuAberto`), not in `/preferencias`. The shell is a `min-h-dvh flex flex-col` column with `<main class="flex-1">`, so the footer (desktop only — phones have the bottom bar) always sits at the bottom of short pages. Full-height screens (chats) use `h-[calc(100dvh-var(--app-chrome))]`; `--app-chrome` lives in `styles.css` and must match the header/`<main>` paddings in `layout.component.html`. Wide tables get a card list below `sm` (`sm:hidden` cards + `hidden sm:block` table).

| Role          | Paths                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------------------------------------- |
| ADMIN         | `/inicio`, `/metricas`, `/comunidades`, `/usuarios`, `/suporte`, `/configuracoes`, `/sistema` (Super Admin)      |
| GOM           | `/inicio`, `/cegs`, `/claims`, `/fila`, `/itens`, `/envios`, `/financeiro`, `/membros`, `/ajustes`, `/mensagens` |
| GOM or JOINER | `/feedbacks`                                                                                                     |
| JOINER        | `/inicio`, `/vitrine`, `/claims`, `/compras`, `/envios`, `/cegs`, `/financeiro`, `/mensagens`                    |
| any logged-in | `/calculadora`, `/perfil/:username`, `/preferencias`, `/club/shop`, `/club/social`, `/club/comunidades`          |

### State Management

- **Services + Signals** — global state (`AuthService`, `ThemeService`) lives in root services.
- **Data from the API** — `ApiService` ([api.service.ts](src/app/services/api.service.ts)): `recurso(url, inicial, { roles, intervaloMs? })` binds a GET to the logged-in account (reloads on account change, optional polling while the tab is visible) and exposes `valor` / `estado` / `recarregar` / `ajustar`; `get/post/put/patch/delete` reject with `ErroApi` (message ready for the UI). Wrap lists in `<app-estado-lista [de]="recurso">` (loading / error / retry). A successful write reloads every live `recurso` before resolving (pass `atualizar` to limit it), and navigation refreshes data older than 15 s and run fire-and-forget actions through `AvisosService.tentar(promise)` (toast on failure).
- **Server helpers** — [server/comum.ts](server/comum.ts): `transacao(db, condicao, mensagem, comandos)` (all or nothing; answers 409 when the SQL condition is false at write time — use it for every status transition, so two simultaneous clicks can't both win), `novoId`, `autoria`, `auditar`, `notificar` / `notificarEquipe` / `notificarAdmins`, `avatarSql` (uploaded photos in lists become `/api/avatares/:id`).
- **No mock data in the client.** Example data lives only in `mocks/` (local database only; `npm run mocks` loads, `npm run mocks:claims -- <min>` creates new claim rounds, `npm run mocks:limpar` starts from an empty local database). Nothing in the app depends on the folder. The few `// PENDENTE:` comments left mark features not built yet.
- **Optimistic local state** — status changes use `signal.update()` + immediate array map. Undo (or reload) when the API fails.
- **Forms** — signals with `[value]` + `(input)` (controlled-input style). For `<input type="number">` use `[appNumberValue]` ([NumberValueDirective](src/app/shared/number-value.directive.ts)), which mirrors React's controlled number input semantics. For `<select>`, bind `[selected]` on each `<option>`.
- **Dialogs** — [DialogComponent](src/app/shared/dialog.component.ts) (`<app-dialog [open] (openChange) contentClass overlayClass>`) replaces Radix Dialog: portal to `<body>` (CDK `DomPortalOutlet`), Esc / overlay click → `openChange(false)`, focus moved into the dialog on open (mark an inner scroller with `tabindex="-1" data-foco-inicial`), focus trap (`cdkTrapFocus`), focus restore, body scroll lock. Use `dvh`, never `vh`, for heights. Sync form fields with an `effect` on the `open`/entity inputs.
  - Place modal elements **outside** `space-y-*` containers: in React a closed Radix dialog renders no DOM node, but an Angular host element would count as a child and shift the `:last-child` spacing.
- **Dropdown** — the avatar and navigation menus use Angular CDK Menu (`cdkMenuTriggerFor`, `cdkMenu`, `cdkMenuItem`). Requires `@angular/cdk/overlay-prebuilt.css` (already in `angular.json` styles).

### Icons

Every icon in the app is from **Dinkie Icons** (pixel art on a 12 × 12 grid), rendered by [IconeSolidoDirective](src/app/shared/icone-solido/icone-solido.directive.ts) on an `<svg>` and painted with the text color. Names are typed (`IconeNome`). Never smaller than `h-3` (12 px), or pixels disappear:

```html
<svg appIconeSolido="shopping-bag" class="h-4 w-4"></svg>
<svg [appIconeSolido]="aberto() ? 'up-one' : 'down-one'" class="h-4 w-4"></svg>
```

Usual ones: close `error`, confirm `correct` / `check-one`, add `add-one`, delete `delete`, edit `write`, arrows `left-two` / `right-two`, chevrons `down-one` / `right-one`, loading `ring-one` + `animate-spin`.

**Texts assume nobody's gender** (screens, `aria-label`s, server errors, notifications, e-mails, WhatsApp): no feminine or masculine article before GOM / joiner / admin ("a equipe confere", "ninguém por aqui com esse nome"), and no "x", "@", neutral "e" or "(a)". In the UI `DONA` reads "responsável". Database values and identifiers keep their names.

**No emojis** in the app, notifications or ready-made texts: use an icon. Button and menu icons are static; only pop-ups and unread notifications move.

Whitespace caveat: JSX drops whitespace at line breaks, Angular collapses it to one space. Where an icon is followed by text in a non-flex inline context (e.g. `cozy-pill` with an inline icon), keep the text glued to `</svg>`.

Names in the code are the app's own: [scripts/gerar-icones.mjs](scripts/gerar-icones.mjs) maps each one to a Dinkie icon (`ICONES`) or to a drawing for what the set lacks (`DESENHOS`: trash, plus, arrows, key, card…). Only those ship to the browser. For a new icon, add a line there and run `npm run icones`. Plain text (`<option>`, push, WhatsApp) can't hold icons and has none. Notification icons come from `ICONE_TIPO` in the notification center.

**Pop-ups de sucesso**: `avisos.tentar(promise, { titulo, mensagem?, icone })` (or `avisos.sucesso(...)`) shows an animated pop-up that doesn't block the screen and closes by itself; shared ones are in [sucesso.ts](src/app/lib/sucesso.ts). The motion belongs to the icon (`GESTO` in [icone-animado](src/app/shared/icone-animado/icone-animado.component.ts), also used by the confirm dialog) and is off under `prefers-reduced-motion`. `ConfirmService` takes `icone` too (default `"delete"`).

### Key Domain Types

Canonical types live in [src/app/lib/gom-types.ts](src/app/lib/gom-types.ts) and [src/app/lib/admin-types.ts](src/app/lib/admin-types.ts).

```ts
// SolicitacaoGOM — Mercari purchase request
interface SolicitacaoGOM {
  id;
  joinerId;
  joinerNome;
  joinerUsername;
  linkMercari;
  itens: Record<ItemKey, number>;
  valorJpy;
  valorBrl;
  formaPagamento: "pix" | "cartao";
  parcelas;
  status: "PENDENTE" | "AGUARDANDO_PAGAMENTO" | "COMPRADO";
  dataSolicitacao;
  rastreio?;
}

// ItemKey — item types for markup calculation
type ItemKey =
  "photocard" | "postcard" | "adesivo" | "pequeno" | "pelucia_pequena" | "album" | "grande";

// GlobalUser — platform user (admin view)
interface GlobalUser {
  id;
  username;
  nome;
  email;
  role: "ADMIN" | "GOM" | "JOINER";
  status: "ATIVO" | "SUSPENSO";
  cadastro;
  ultimaAtividade;
  totalCegs;
}
```

### Tabelas reservadas (sem tela)

Migration 0009 keeps the leftovers of the first database draft, unused by the app so far: `ceg_importacao` (purchase, import costs, dates and tracking of a CEG), `ceg_item_custos` (due dates, late fee, freight and import tax per item; what the app charges is in "Frete e taxas da CEG"), `mercari_wishlist`, the column `cegs.loja` (history from before `origem`), and the columns `pedidos_mercari.nome_item` / `imagem_url` and `comprovantes.valor_cents`. Use them when building those features.

### Design System

Tailwind CSS v4 (via `@tailwindcss/postcss`, see `.postcssrc.json`) with OKLCH colors defined in [src/styles.css](src/styles.css). Most styling is Tailwind classes in templates; component `.scss` files only set the host `display` (`block` by default, `contents` for modal/dialog wrappers). Custom utilities in `@layer utilities`:

| Class             | Purpose                             |
| ----------------- | ----------------------------------- |
| `.cozy-card`      | Rounded card with border + shadow   |
| `.cozy-pill`      | Pill badge (`rounded-pill`, padded) |
| `.silver-surface` | Gradient background                 |
| `.no-scrollbar`   | Hides scrollbar (Webkit + Firefox)  |

**Rounding**: every `rounded-*` radius goes through `--radius-scale` in `styles.css` (one number changes the whole app). Use `rounded-pill` for badges and counters and `rounded-circulo` for square icon buttons; `rounded-full` ignores the scale and is only for spinners, status dots, switches and progress bars.

Theme: `ThemeService` sets `data-theme` (classic-elegance [default], winter-frost, matcha-latte, spring-blossom, berry-vanilla — each theme only defines `--bg-color`, `--text-color`, `--primary-color`, `--secondary-color` (+ `--on-*`); semantic tokens are derived with `color-mix`) and the `.dark` class on `<html>`, persisted in `localStorage` (`knodori-color-theme`, `knodori-mode`).

**Before entering the app** (login, password recovery, onboarding, and any page without a session, such as the legal documents) the look is always black/white/gray: `LayoutComponent` calls `ThemeService.setNeutro()`, which puts `data-theme="mono"` on `<html>` and drops `.dark` without touching what the person saved. `mono` is not in `THEME_META`. The Google icon keeps its official colors.

Checkboxes and radios are drawn in `@layer base` of `styles.css` with the theme colors: use a plain `<input>` with only its size (`h-4 w-4` or `h-5 w-5`, plus `shrink-0`). The currency is always written `R$`, never in lower case.

Global cursor rules are in `@layer base`: `button:not(:disabled)`, `a`, `select:not(:disabled)`, `[role="button"]` all get `cursor-pointer`; disabled elements get `cursor-not-allowed`.

**Critical CSS caveat:** `.cozy-card` sets `background-color: var(--color-card)` and is declared _after_ Tailwind-generated utilities in the CSS cascade. This means `class="cozy-card bg-primary"` will render as a white card — `cozy-card` wins. When a card needs a colored background, skip `cozy-card` and replicate manually:

```html
<!-- Wrong — bg-primary is overridden by cozy-card -->
<div class="cozy-card bg-primary p-5">
  <!-- Correct -->
  <div class="rounded-3xl border border-primary/30 bg-primary p-5 shadow-sm"></div>
</div>
```

Font stack: `SF Pro Rounded`, `Nunito`, `Quicksand`.

### App Logo

The official logo is `public/images/init/logo.svg` (served at `/images/init/logo.svg`), used in the header. It is black with a transparent background, so on dark or colored surfaces it needs a light tile (`dark:bg-slate-200`). PNG versions with the white cat on black (bump `?v=` in `index.html` when the favicon changes): `icon.png` (favicon and og:image), `app-192.png` (apple-touch-icon, manifest, push) and `app-512.png` (manifest, maskable). If it fails to load, a Heart icon fallback is shown automatically.

**Community logo** (`comunidades.logo_key`, optional, only the dona changes it, `POST/DELETE /api/comunidade/logo` in [server/logos.ts](server/logos.ts)): replaces the KNODORI one in the header while that community is open (`AuthUser.comunidadeLogo`), next to the community's name (`nomeNoTopo`, desktop), and shows on its notices (bell and push icon) and in the photo menu. `GET /api/logos/:id` needs no session, because the browser fetches the push icon by itself; the id is random and changes on every upload, so it is cached. The browser sends it as a 256 px square PNG (`prepararLogo`). Notices of the platform keep the KNODORI look.

### Perfil público & preferências

`/perfil/:username` (no `@`, [perfil.page](src/app/pages/perfil/perfil.page.ts)) shows the public profile from `GET /api/perfis/:username` ([server/perfis.ts](server/perfis.ts); type `PerfilPublico` in [perfil.ts](src/app/lib/perfil.ts)). The response never has e-mail or role, and has the phone and age only for the team of a community where the person is a joiner. The profile itself, the phone (when visible) and the ads are the same on the whole platform. **Items and activities** (`comunidade`, [server/perfil-comunidade.ts](server/perfil-comunidade.ts)) are the ones of the community the viewer has open, only when both take part in it; on her own profile the person sees every community she is in (team or joiner, the open one first), each in its own card. Two views: the public one (only the items, no values nor payment, and **no activities**: `atividades` is absent) and the complete one (the person herself and that community's team). `users.perfil_privado` (`PrivacidadePerfilComponent`, only in `/preferencias`; public by default) leaves only name, @, photo and cover for everyone else, platform admins included; the team keeps the complete view of its joiners. A new activity goes in `FONTES`; suspended, un-onboarded and unknown accounts give the same 404, and an old @ returns the current profile. The owner edits in `EditarPerfilComponent` (full screen on phones; `canDeactivate` + confirm before discarding), saved by `AuthService.salvarPerfil()`. The cover lives in `perfil_capas` (not in `users`: D1 rows are limited to 2 MB). Password, notices, private profile and data live in `/preferencias` (all roles); colors are in the photo menu. Onboarding requires a WhatsApp with area code (`telefoneValido`; it can be changed later, not erased; accounts from before the rule may have none) and has a mandatory password step for accounts without one (`AuthUser.temSenha`, `POST /api/auth/senha`, `SenhaFormComponent`).

Always render people with the shared components: `<app-avatar [src] [nome] class="h-8 w-8 rounded-xl">` (photo, preset icon or initials) and `<app-link-perfil [username]>` for an @ (never inside a button or another link).

### Deletions need confirmation

Every delete in the app goes through `ConfirmService.confirmar({ titulo, mensagem?, confirmar? })` ([confirm.service.ts](src/app/shared/confirm-dialog/confirm.service.ts)), which resolves a `Promise<boolean>` from the single `<app-confirm-dialog>` mounted in `app.html`. It stacks on top of other dialogs (z-60).

### Autoria (signatures)

Every action that changes data records who did it, from the logged-in user's registration: `Autoria` (`id`, `nome`, `username`, `em`) in [autoria.ts](src/app/lib/autoria.ts). The server signs with the session account (`autoria()` / `auditar()` in [server/comum.ts](server/comum.ts)) and stores who did it on the changed record (`atualizadoPor`, `decididoPor`, `confirmadoPor`, `por`, `enviadoPor`…) plus a row in `auditoria`; the client never sends authorship. There is no history screen — authorship is shown **only** as a signature next to the record, always through `<app-assinatura [por] acao="confirmado por">` ([assinatura.component.ts](src/app/shared/assinatura/assinatura.component.ts)). New mutations must do the same.

### Moderação de joiners

An account of the team can't be the target (409; she leaves the team first). On `/membros` the GOM (dona or admin of the community) can only **request** the removal (leaves the community) or ban (account `SUSPENSO` on the platform + leaves the community) of a joiner, with a mandatory reason (`MOTIVO_MIN`). Requests live in `ModeracaoService` ([moderacao.service.ts](src/app/services/moderacao.service.ts); types in [moderacao-types.ts](src/app/lib/moderacao-types.ts)); the platform admin approves/declines them at the top of `/usuarios` (`SolicitacoesModeracao`, nav badge). Approving applies the change through `UsuariosService` ([usuarios.service.ts](src/app/services/usuarios.service.ts) — single source of account status; login refuses `SUSPENSO`) and `ComunidadeService.removerJoiner()`. Joiner ↔ community membership is `ParticipacaoJoiner` in `ComunidadeService` (`participa`, `comunidadesDaJoiner`); every `CegGOM` has a `comunidadeId`.

### Tags & busca

The team tags a whole CEG (`cegs.tags`) or single items (`itens_banco.tags`, like the category: also when set from the CEG), both JSON lists cleaned by `TagsSchema` ([server/itens.ts](server/itens.ts)); an absent `tags` in an edit keeps the current ones. For whoever searches, an item has its own tags plus the ones of its CEG, so in a mixed CEG only the matching items stay on screen. Rules in [tags.ts](src/app/lib/tags.ts) (screen and server): `achou()` (every word of the search, no accents), `temTags()` (all the chosen tags), `tagsEmUso()`. Filtering is on the client, on `/vitrine`, `/cegs` (team), `/itens` and the item picker of the claims chat (item tags only). Use `<app-campo-tags [(tags)]>` to edit (suggests tags in use), `<app-filtro-tags>` to filter and `<app-lista-tags>` to show.

### Frete e taxas da CEG

The team charges from the "cobrar frete e taxas" button on each CEG card (`CobrarCegModalComponent`, the same one `/fila` opens for a caixa), typing how much **one unit of each item type** cost (freight and fees, `ValoresPorTipo` in [cobranca-ceg.ts](src/app/lib/cobranca-ceg.ts)); items without category have their own line. Server: [server/cobrancas-ceg.ts](server/cobrancas-ceg.ts). `POST /api/cegs/:id/cobrancas` works out each joiner's part from her confirmed items, stores it (`ceg_cobrancas`, `ceg_cobranca_joiners`) and notifies her. A CEG may have several charges, each with its own date to pay; the dona's items are left out; a caixa must be closed first. It can be cancelled only while nobody paid or sent a receipt. Client: `CegGOM.cobrancas` (a joiner gets only her part), paid through a receipt with context `COBRANCA_CAIXA` and the **charge's id** (old caixa charges kept the caixa's id).

### Taxa de atraso

Off by default; the whole team sets it in Ajustes da comunidade › taxas (`config_atraso`: value, `prazo_dias`, base `DIA`, `ITEM` or `CEG`; [atraso.ts](src/app/lib/atraso.ts), [server/atraso.ts](server/atraso.ts)). It applies to claim items (CEG and avulsos) and to the charges above, never to Mercari orders or the national freight. The due date counts from the claim confirmation, or is the date chosen in the charge; what was open when it was turned on counts from that day (`desde`). `DIA` and `CEG` count once per CEG (per item, for an avulso), however many items are late. Everything is computed in SQL: `vw_vencimentos` → `vw_atrasos` (still running) → `vw_atrasos_abertos` → `vw_debitos` (`ATRASO` rows), so sums, Pix and charges include it. Sending a receipt freezes it in `multas_atraso`: call `fixarAtraso()` **before** any new INSERT of a receipt of those contexts. "dispensar" (debtors list on `/membros`) sets it to zero.

**D1 accepts at most 5 terms in a `UNION`** (plain SQLite takes 500): split bigger views.

### Grupos de itens (itens que só saem juntos)

An item can have a color group and the colors it must go out with: `itens_banco.grupo`, JSON `{ cor, saiCom }` (`Grupo` in [grupos.ts](src/app/lib/grupos.ts), 10 colors, screen and server), kept only on the bank item like the category and also set from the CEG or in bulk (`GRUPO`). In an edit, absent keeps and `null` clears. `gruposSemPar()` says which groups have no pair: any item of one of the `saiCom` colors is enough, among the person's active claims in the **same CEG** (or among the avulsos). **It only informs, never blocks**: the vitrine confirmation, the claims chat (draft, typed text and claims in the queue) and the team's queue (`ClaimsService.grupoSemPar`); confirming stays the team's decision. Edit with `<app-campo-grupo>`, show with `<app-selo-grupo>`. "colar lista" has no group.

### Vitrine de CEGs (joiner)

`/vitrine` ([vitrine-cegs](src/app/components/joiner/vitrine-cegs/vitrine-cegs.component.ts)) lists the `ABERTA` CEGs of the joiner's active community (`ClaimsService.cegsDaJoiner`) with their items, queue and her claims (status + payment). "dar claim" calls `POST /api/cegs/:id/claims`, which goes through the same `publicar()` as the chat ([server/claims.ts](server/claims.ts)): it posts a CLAIM message in the round's room, so queue, GOM confirmation, reservation, inventory and payment are one flow. The server checks the rules (joiner only, member of the CEG's community, round open); `bloqueioDeClaim()` only explains them on screen. A CEG whose status leaves `ABERTA` ends its round (`estado()` returns `ENCERRADA`). The page also has the "itens avulsos" section (below).

**Itens avulsos** ([server/avulsos.ts](server/avulsos.ts)): free bank items (no CEG, `itens_banco.na_vitrine = 1`) are for sale without a round. `NA_VITRINE` is what shows, `A_VENDA` what accepts a claim. `GET /api/vitrine/avulsos` returns only item data, the queue size and the caller's own position. `POST /api/vitrine/avulsos/:id/claims` puts the item in the community's internal CEG (`cegs.avulsos = 1`, at most one per community, created on the first claim, its own `status` means nothing: each item has one, see Status below) and publishes through the same `publicar()`, so queue, decision, payment and envio are the usual ones. Its room is always open and shows who wrote, like the rounds, but only the `ITM-` code becomes a claim. While it has an active claim the item can't be deleted, repriced or linked to another CEG (conditions inside `transacao()`); with no active claim it counts as free. The internal CEG never shows in CEG lists: `CegsService.cegs` leaves it out (`todas` has it) and `cegDaEquipe` refuses it. Use `avulsos = 0` in new queries that list or count CEGs.

The "nova CEG" modal ([criar-ceg-modal](src/app/components/gom/gerenciamento-cegs/criar-ceg-modal/criar-ceg-modal.component.ts)) has the same fields as the detail panel — data + status, items (code/name/price/category) and the claim round (open/close/warning). Items and round are optional; the round can only be turned on with an item. `POST /api/cegs` creates everything in one transaction. "colar lista" (`ColarListaModalComponent`, parser in [colar-lista.ts](src/app/lib/colar-lista.ts)) adds up to 300 items at once with an editable preview, here and in an existing CEG (`POST /api/cegs/:id/itens-em-lote`, all or nothing).

### Comunidade & admins (GOM)

An account can be in several communities with its own `papel` in each (see Role). `comunidadeDaSessao()` / `comunidadeDaDona()` always mean the active one; `GET /api/minhas-comunidades` lists all of them, team and joiner, with `papel` and what is pending, and `POST /api/auth/comunidade` switches (photo menu; full page load). Notices carry `notifications.comunidade_id` and `role`; the bell shows the ones of every community and opening one switches to it, on the side it belongs to (`comunidade.como`). API in [server/comunidade.ts](server/comunidade.ts), client `ComunidadeService` ([comunidade.service.ts](src/app/services/comunidade.service.ts)): `comunidade` / `membros` / `joiners` for the GOM team, `recursoMinhas` (what the account can open), `minhas` (where it takes part) and `daJoiner` (the active one, when she is a joiner in it). `notificar()` always takes the `comunidadeId` of the notice (null when the person isn't in it): opening it switches to that community. Admins join with the team code (see Entrada). Removing an admin takes effect at once and leaves the person's other communities alone. Only the dona manages admins and edits the community data (`comunidadeDaDona`); the whole team edits the fees. `JoinerResumo` totals come from the views `vw_compras` and `vw_debitos` (migration 0007); a debt older than 15 days means `INADIMPLENTE`. Pricing uses the community's fees (`config_taxas`, default in `pricing-engine.ts`), which never reach a joiner.

### Mensagens prontas (GOM)

Every ready-made text sent to joiners is a template in [mensagens-prontas.ts](src/app/lib/mensagens-prontas.ts) (`MODELOS`: default text, `{variables}` with examples, when it goes out), used by screen and server. The whole team edits them in Ajustes da comunidade › mensagens (`/ajustes?aba=mensagens&modelo=<key>`, linked from the screens that use each text). Table `mensagens_prontas` stores only the edited ones; no row = default. Server: [server/mensagens-prontas.ts](server/mensagens-prontas.ts); in an action, `const montar = await mensagensDaEquipe(db, user)` and then `montar("claim_confirmado", { item })`. Client: `MensagensProntasService.montar()`. **A new notice from the team to joiners should be a new entry in `MODELOS`, not a string in the handler.** Notice titles, reasons typed on the spot, CEG news, time-based alerts and the WhatsApp template approved by Meta are not editable. When a text is shown in an editable field, derive it with a `computed` string, so a list reload doesn't erase what was typed.

### Entrada na comunidade

**A community is open unless its dona locks it** (`comunidades.trancada`, `PUT /api/comunidade/tranca`, in Ajustes da comunidade › comunidade). Every community is listed on `/club/comunidades` (`GET /api/club/comunidades`, only public data: name, logo, instagram, counts, and the dona's @ unless her profile is private; never who the joiners are). In an open one any account becomes a joiner at once (`POST /api/club/comunidades/:id/entrar`, `ClubService.entrar`), the team gets a notice (with the age up to 16) and the app opens it. Whoever was removed from it, or had the last request refused (`barrada`), still goes through approval. A locked one takes only the code plus the approval, as below. **The team code always needs the dona's approval**, locked or not. A joiner leaves by herself in the same screen (`POST /api/club/comunidades/:id/sair`, `AuthService.sairDaComunidade`; not for the team): her claims in the queue are withdrawn, everything already bought or owed stays, and the team gets a notice. Coming back follows the usual entry rules.

Each community has two codes, in Ajustes da comunidade › comunidade, and only the dona replaces them: `codigo_entrada` (joiner, shown to the team) and `codigo_equipe` (admin, starts with `EQ`, shown only to the dona). The person types either one in `EntrarComunidadeComponent` (`/club/comunidades`, linked from the photo menu; also `/inicio` while she has no community, `/vitrine` and `/preferencias#comunidades`) and, in a locked community or for the team, gets in only after approval at the top of `/membros` (`PedidosEntradaComponent`, nav badge): any team member answers joiner requests, only the dona sees and answers the ones for the team. A joiner who enters the team keeps her purchases and stays a joiner there too; leaving the team doesn't touch them. An approval never switches the community the person has open. Server: [server/entrada.ts](server/entrada.ts), table `comunidade_pedidos` (`papel`; one pending request per account and community).

### Cadastro de comunidade (new GOMs)

KNODORI hosts many communities. Every new account (Google or e-mail) starts as `JOINER`; a GOM chooses "sou GOM" in the onboarding, or uses `CadastrarComunidadeComponent` (`/inicio` while she has no community, and `/preferencias`, for joiners and GOMs), which creates a pending row in `comunidade_cadastros`. Only the platform admin's approval (top of `/usuarios`, `CadastrosComunidadeComponent`) creates the community and gives the GOM role, in one transaction ([server/cadastro-comunidade.ts](server/cadastro-comunidade.ts)). Who is a joiner elsewhere can have a community too, and stays a joiner there.

### Privacidade (LGPD)

- **Documents**: public routes `/termos`, `/privacidade`, `/termo-gom` ([documento-legal.page](src/app/pages/documento-legal/documento-legal.page.ts)), texts in [legal-textos.ts](src/app/lib/legal-textos.ts). [legal.ts](src/app/lib/legal.ts) has the versions in force (`VERSOES`) and `PLATAFORMA` (who is responsible, contact, retention): while any is `null` the pages show a draft banner. Bump `VERSOES` when a text changes in a way that affects people.
- **Aceite**: table `aceites` (account, document, version). Required in the onboarding (`aceiteTermos`) and in the community registration (`aceite`, the GOM term). `AuthUser.aceitesPendentes` lists what is missing; while it isn't empty `needsOnboarding` is true, the API answers 403 and `/onboarding` shows `AceiteScreenComponent`.
- **Idade**: `users.nascimento` is mandatory in the onboarding; accounts without it give it with the next acceptance (`AuthUser.temNascimento`). `erroNascimento()` in `lib/auth.ts` (screen and server) only checks that the date is valid: there is no minimum age. Up to 16 (`IDADE_AVISO`, `avisarIdade()`) the community team is warned: in the entry request notice, with a highlighted age in `/membros`, and when someone already in the community gives the date later. The form shows no text about age. The date never leaves the server except in the person's own export: only the age (`idadeDe`) goes to the community team (`JoinerResumo.idade`, `/membros`) and to the platform admin (`GlobalUser.idade`, `/usuarios`).
- **Own data** ([server/privacidade.ts](server/privacidade.ts), under `/api/auth` so it works without the acceptance): `GET /dados` (JSON export, only the account's own data), `GET /exclusao` (what blocks the deletion), `POST /excluir` (password; only marks `users.exclusao_pedida_em`) and `DELETE /excluir` (cancels). The data is erased only `DIAS_EXCLUSAO` (30) days after the request, by the cron (`excluirVencidas`); until then the account works normally, and a new pending payment or delivery holds it. **Nothing else in the app erases an account's data.** Deletion anonymizes the `users` row (`excluida_em`) and every copy of the person's data; paid purchases and receipts stay. **A new table or column with personal data must be added to both `PARTES` and `apagarConta`.** Donas and platform admins can't delete themselves there.

### Pricing (server-only)

The JPY→BRL engine runs **only on the server** in [server/pricing-engine.ts](server/pricing-engine.ts), exposed as `POST /api/pricing` (session required) by [server/worker.ts](server/worker.ts) (Zod-validated). The credit card fee table never reaches the browser; the client receives final values in cents. Client side, `PricingService.createCalculator()` ([pricing.service.ts](src/app/services/pricing.service.ts)) gives a debounced (350 ms) calculator with `resultado` / `loading` / `error` signals — used by `SimuladorCotacao`.

```
BRL = ((JPY + acrescimoBaseJpy) × fatorIdrJpy × taxaIdrBrl) × (1 + spreadWise/100) + markupItens
```

Set rule: from `MINIMO_PARA_SET` units of a type (2 photocards) in one listing, that type's markup is charged once instead of per unit. `PricingResult.sets` says which types counted as a set (the screen shows "conta como set", never the markup). The order keeps the real quantity.

`ConfigTaxasGOM` holds all configurable parameters. `calcularValorBrl()` (client-side preview) is exported from [painel-taxas.component.ts](src/app/components/gom/painel-taxas/painel-taxas.component.ts).

The `/calculadora` page uses the same endpoint. Card fee percentages are never sent to the client (only totals).

### Fila Mercari & caixas mercari

`MercariStatus` ([gom-types.ts](src/app/lib/gom-types.ts), `MERCARI_ETAPAS`) follows the flow: na fila → aguard. pgto → pago → pedido feito → compra confirmada → na warehouse → caixa fechada → chegou na comunidade → envio liberado. Server: [server/pedidos.ts](server/pedidos.ts) decides price, stages, box actions and notices; `PedidosMercariService` ([pedidos-mercari.service.ts](src/app/services/pedidos-mercari.service.ts)) only reads `/api/pedidos` and calls the API (fila, GOM dashboard, financeiro, joiner screens). On `/fila` the GOM changes the first six stages in the status column (a `<select>`); "compra confirmada" opens `ConfirmarCompraModal` (proof images + which caixa). A caixa mercari is a CEG with `tipo: "CAIXA_MERCARI"` (`CegsService`, [cegs.service.ts](src/app/services/cegs.service.ts), also backs the CEGs page); confirmed orders go to an open caixa ("caixa mercari N", created on demand). The last stages are caixa-wide actions in `CaixasMercari`: fechar (all orders must be na warehouse) → cobrar fretes e taxas (see Frete e taxas da CEG) → chegou na GOM → liberar envio nacional. Each step notifies the joiners. The joiner side reads the same service: Minhas Compras maps the logged-in joiner's orders with `toPedidoJoiner()` (see Minhas compras) ([minhas-compras.model.ts](src/app/components/joiner/minhas-compras/minhas-compras.model.ts)), the `/calculadora` submit calls `PedidosMercariService.criar()` (the server recalculates the price and ignores any value sent), and confirming a repasse changes the order's owner in the same transaction. Proof images are in R2 and served by `GET /api/proofs/:id` with the same access check as the order.

### Minhas compras (joiner)

`/compras` ([minhas-compras](src/app/components/joiner/minhas-compras/minhas-compras.component.ts)) lists everything the account bought, paid or not: Mercari orders (`PedidoCardComponent`) and confirmed claims of CEGs and avulsos (`ItemClaimCardComponent`), with filters by origin and payment (`situacaoDoPedido` / `situacaoDoClaim`; a paid Mercari order counts as "a pagar" again while its caixa charge is open). Claims still in the queue stay only in `/claims`. Paying, repasse, envio and feedback are actions of each item; there is no page-wide repasse button.

**Pagar de uma vez** (claims and avulsos only, not Mercari orders): the joiner ticks a whole CEG or single items; the total sits in a bar fixed above the phone navigation, and `PagarItensModalComponent` pays. `POST /api/pagamentos` ([server/pagamentos.ts](server/pagamentos.ts)) takes only item ids and returns the sum, the Pix "copia e cola" code with the amount ([pix.ts](src/app/lib/pix.ts)) and the card totals (`opcoesNoCartao`, same fees as the calculator; the percentages never leave the server). Card opens a `wa.me` chat with the team and records nothing. `POST /api/pagamentos/comprovante` stores one file with one `comprovantes` row per item (`r2_key` = `<key>#<n>`: always read through `servirArquivo`), so the team still marks each item. Items with a receipt being checked are refused. The Pix key and the WhatsApp are in Ajustes da comunidade › recebimento (`comunidades.pix_*`, `whatsapp`), edited only by the dona.

### Minhas CEGs & novidades

`/cegs` ([minhas-cegs](src/app/components/joiner/minhas-cegs/minhas-cegs.component.ts)) lists every CEG where the logged-in joiner has orders or confirmed claims: her items, the CEG status bar, her freight/fee charge and the CEG feed. The feed is `GET /api/novidades` through `CegPostsService` ([ceg-posts.service.ts](src/app/services/ceg-posts.service.ts); types in [ceg-posts-types.ts](src/app/lib/ceg-posts-types.ts)): the GOM publishes `COMUNICADO` / `AVISO` posts from the "novidades" button on each CEG card (`NovidadesModal`), and every joiner with items in that CEG is notified.

### Claims de CEG (rodada + chat)

Server: [server/claims.ts](server/claims.ts) (rounds, queue, chat, decisions), [server/itens.ts](server/itens.ts) (inventory, item bank, schedule) and [server/cegs.ts](server/cegs.ts) (CEGs, news, per-CEG payments). Client: `ClaimsService` ([claims.service.ts](src/app/services/claims.service.ts)) keeps only reads (`/api/claims`: items, schedules, claims) and API calls; types and the pure parser `itensCitados()` (also used by the server) in [claims-types.ts](src/app/lib/claims-types.ts). The GOM registers items (código, nome, valor) and schedules the round in the expandable panel of each CEG card ([ceg-detalhes](src/app/components/gom/gerenciamento-cegs/ceg-detalhes/ceg-detalhes.component.ts)). `/claims` (joiner and GOM) share `ClaimChatComponent` (see Chats below): while the round is open, a joiner's message citing item codes/names becomes one `Claim` per item, with a snapshot of her profile. The database gives `criadoEm` and `seq`, which order the queue; confirming a claim rejects the others of the item, and rejecting the last one frees it. A joiner's response never has another joiner's phone, payment or receipts. The advance warning and opening notices come from `abrirRodadas()` (Cron Trigger every minute, and when a read finds one due through `haRodadaDevida`; sent once). **Rascunho**: before the round opens (and while it is open) the joiner picks items in the chat; the draft lives only in `localStorage`, per account and room ([rascunho-claim.ts](src/app/lib/rascunho-claim.ts)), and `enviarRascunho()` sends it as one normal chat message with the codes, only with the round `ABERTA` (never by itself). Real time through a Durable Object is not built: [docs/claims.md](docs/claims.md).

### Chats (diretas e claims)

Both chats share [chat-ao-vivo.ts](src/app/services/chat-ao-vivo.ts) (first read brings the conversation, then every 2.5 s only what is new, `?desde=`, merged by id) and [fila-de-envio.ts](src/app/services/fila-de-envio.ts) (the message shows at once as "enviando", the field is free for the next one, sends go out one by one per room; a failure shows `<app-estado-envio>` with "tentar de novo"). Each send carries an `envioId` that becomes the message id, so a retry never duplicates a message or a claim. The claims chat reloads `/api/claims` only when a CLAIM or SISTEMA message arrives: anything that changes the queue must post one. The queue order is always the server's. Keep these routes to few database round trips (`db.batch`): `lerSessao` does session + account + team in one, and `placement` in [wrangler.jsonc](wrangler.jsonc) runs the Worker near the database (ENAM).

### Banco de itens & códigos

`/itens` ([banco-itens](src/app/components/gom/banco-itens/banco-itens.component.ts)) is the community's item bank: the GOM registers one or more items at once (`NovosItensModalComponent`, the same rows as "nova CEG"; `POST /api/banco-itens/em-lote`, all or nothing, photos sent after; "colar lista" works there too, with `semCodigo`), edits each in `ItemBancoModal`, and later links them to a CEG with `AtrelarItensModal`. `AtrelarItensModal` is opened from the bank (CEG to choose, item pre-selected) and from the "do banco de itens" button in the CEG's inventory (`cegId` fixed). **Every item created in a CEG is also created in the bank**, linked, in the same transaction (`comandosItensNovos` in [server/itens.ts](server/itens.ts)); renaming it in the CEG renames it in the bank, while the price is independent. The category lives only in `itens_banco.categoria`, also when set from the CEG. State: `BancoItensService` ([banco-itens.service.ts](src/app/services/banco-itens.service.ts)); types and the pure helpers `proximoCodigo` / `sugerirCodigosClaim` in [banco-itens-types.ts](src/app/lib/banco-itens-types.ts). Each bank item is a unit: it sits in at most one CEG. `POST /api/cegs/:id/itens-do-banco` (all or nothing) creates the `CegItem` with `bancoId`, its own claim code and price for that CEG. **Photos** (`item_fotos`, optional, any number per item, `POST /api/banco-itens/:id/fotos`, `GET/DELETE /api/item-fotos/:id`): the proof of the item. They belong to the bank item, so they go with it into a CEG and back. Everyone who sees the CEG sees the photos of its items; those of an avulso show while it is on the vitrine, and afterwards only to the team and to whoever has it. `itens_banco.foto_key` is no longer used. Show them with `<app-foto-item [fotos]>` and edit them with `<app-fotos-do-item>`. **A CEG also has its own images** (`ceg_imagens`, any number, `POST /api/cegs/:id/imagens`, `GET/DELETE /api/ceg-imagens/:id`), included in the "nova CEG" modal or in the detail panel and shown through `<app-galeria-imagens>`. Pick files with `<app-escolher-imagens>` (`compacto` in item rows) and send them with `ApiService.enviarImagens`, which splits them into requests of `IMAGENS_POR_ENVIO`; there is no limit on the total. The link is **derived** (`ClaimsService.itemDoBanco`), never stored on the bank item. Removing the `CegItem` (only while `DISPONIVEL`) returns the item to the bank. Only `ABERTA` CEGs whose round isn't `ENCERRADA` accept items (`cegsParaAtrelar`). `BancoItensService` doesn't inject `ClaimsService`.

**Several items at once** (`POST /api/banco-itens/em-massa`, [server/itens-em-massa.ts](server/itens-em-massa.ts)): `ids` are always bank ids, `acao` is `TIRAR`, `EXCLUIR`, `VALOR`, `DESCONTO`, `CATEGORIA` or `TAGS` (added to the current ones). With `cegId` the value is the one of that CEG; without it, the bank's base value. Items that can't take the action (with a claim, already paid…) are skipped and come back in `ignorados`; the others change all or nothing. Client: `SelecaoItensService` (one list selecting at a time) + `<app-acoes-em-massa>`, used on `/itens` and in the CEG detail.

**Desconto (SALE)** ([desconto.ts](src/app/lib/desconto.ts), screen and server): `valor_cents` is always what the person pays; with a discount, `valor_cheio_cents` (`itens_banco` and `ceg_items`) keeps the price before it, `NULL` = no discount. So sums, charges and Pix never need to know about discounts. The API takes `valor` (full price) + `desconto` (whole %, 0 to 99, 0 removes) and returns `valor` (final) + `valorCheio`. An edit without `desconto` and with the same final value keeps it; a new value drops it. Like the price, the discount in a CEG is independent of the one in the bank, and neither changes once the item is paid (or, for an avulso, has a claim). Show prices with `<app-preco [valor] [cheio]>`. The vitrine shows discounted items first, in the SALE section (biggest discount first, with its own filter): an avulso leaves its usual list, an item of a CEG stays in the CEG's list too.

**Deleting a CEG** (`DELETE /api/cegs/:id?itens=BANCO|EXCLUIR`, `ExcluirCegModalComponent`, opened only from the end of the CEG's details, to avoid a misclick): refused with a confirmed claim, a Mercari order or any repasse, so a purchase never disappears (use `FINALIZADA` instead). Claims in the queue are cancelled with a notice; the items go back to the bank or are deleted too, as the team chooses.

**Origem** of a CEG ([origem.ts](src/app/lib/origem.ts), used by screen and server): `INTER` (country required) or `NACIONAL`. `moedaDaOrigem()` derives the currency; one sent by the client is ignored. Item prices are always in BRL. Old USD CEGs have no country until someone edits them. Show it with `rotuloOrigem()` ("inter · JP · JPY"). Caixas mercari are always inter/JP and refuse a change.

**Status** ([ceg-status.ts](src/app/lib/ceg-status.ts), used by screen and server; labels in `CEG_STATUS_META`): each origin has its own list (`STATUS_DA_ORIGEM`). Inter: `ABERTA` → `FECHADA` → `TRANSITO_WH` → `CHEGOU_WH` → `TRANSITO_BR` → `CHEGOU_BR` → `ENVIOS` → `FINALIZADA`. Nacional: `ABERTA` → `FECHADA` → `TRANSITO_GOM` → `CHEGOU_GOM` → `ENVIOS` → `FINALIZADA`. The server refuses a status of the other origin, and changing the origin converts the current one (`statusNaOrigem`). Items of a CEG can be shipped only from `ENVIOS` on. An **avulso** has its own status (`STATUS_AVULSO`, `itens_banco.etapa`, default `DISPONIVEL`): the same list with `DISPONIVEL`/`RESERVADO` instead of `ABERTA`/`FECHADA`. The status in force is always read through `ETAPA_AVULSO` ([server/avulsos.ts](server/avulsos.ts)), never from the column: while the column is one of those two, a claim makes it `RESERVADO` and the payment makes it `CHEGOU_GOM` (envio released), and undoing either goes back by itself. Set by hand, `RESERVADO` keeps the item on the vitrine without accepting claims. The item stays on the vitrine until it is **paid** (or `FINALIZADA`); a change by hand notifies whoever has it. The caixa mercari keeps following the actions on `/fila`.

Codes: `id` is the internal key on every entity (not shown in the UI). `CegGOM.codigo` (`CEG-001`) and `ItemBanco.codigo` (`ITM-0001`) are readable, unique per community and generated by the server. `CegItem.codigo` is the claim code, unique only within the CEG.

### Envios nacionais

Server: [server/envios.ts](server/envios.ts) (rules, signed events, notices); client `EnviosService` ([envios.service.ts](src/app/services/envios.service.ts)) reads `GET /api/envios` and its actions resolve to an error message or `null`; types and stage metadata in [envios-types.ts](src/app/lib/envios-types.ts). `/envios` lists what is **ready to ship** (`prontos`: Mercari orders `ENVIO_LIBERADO` + confirmed, paid claims of CEGs in `ENVIOS`/`FINALIZADA` and of avulsos in `CHEGOU_GOM`/`ENVIOS`/`FINALIZADA` (`PODE_ENVIAR` in [server/avulsos.ts](server/avulsos.ts)), minus items already in an envio or with a pending repasse, computed on the server; one envio carries items of a single community) and the joiner's envios; she picks only items, address (pre-filled with her last one) and an optional note. The only statuses, in this order (`ETAPAS_ENVIO`): `PENDENTE` → `EMBALADO` → `AGUARDANDO` → `COTACAO_ENVIADA` → `FRETE_PAGO` → `A_CAMINHO` (a caminho do destinatário) → `ENTREGUE` → `FEEDBACK_FEITO`. `AGUARDANDO` is the incident state (carrier, retention, missing data…): the GOM sets it with a mandatory reason from any step up to `A_CAMINHO` and `retomar()` returns to the previous step (`etapaAntesDeAguardar`). **The freight value never goes through the app**: the team sends the options with a print by chat or WhatsApp (shortcuts on the card) and marks "opções de frete enviadas" (`/opcoes-de-frete` → `COTACAO_ENVIADA`), which sets `prazoPagamento` (`PRAZO_PAGAMENTO_DIAS`); the joiner pays with a comprovante; the GOM confirms (`FRETE_PAGO`), posts with a Correios tracking code (also written to the Mercari orders), marks delivered; the first item feedback moves it to `FEEDBACK_FEITO` (see Feedbacks). There is no pickup in person: every envio goes through freight options and Correios. `modalidade` (`PAC`, `SEDEX`, `RETIRADA`) and `frete_cents` only exist in old envios, which stay readable and still count in the sums. `/envios` filters by "a fazer" (same rule as the nav badge), "todos" and each status in order. Every step is an `EventoEnvio` signed with `Autoria` and notifies the other side; cancelling (confirm popup, only before `A_CAMINHO`) deletes the envio and returns the items to "prontos". `EnvioCardComponent` is shared by both views (actions via `<ng-content>`; progress bar = `FLUXO_ENVIO`, orange while aguardando). The "solicitar envio nacional" button in Minhas Compras opens `/envios?pedido=…` and shows the envio stage once requested.

### Feedbacks

`/feedbacks` ([galeria-feedbacks](src/app/components/feedbacks/galeria-feedbacks/galeria-feedbacks.component.ts), same component for GOM and joiner) is the community's gallery. Server: [server/feedbacks.ts](server/feedbacks.ts); client `FeedbacksService`; types in [feedbacks-types.ts](src/app/lib/feedbacks-types.ts). One table, `feedbacks`, with three `tipo`s: `ITEM` (one per delivered item, written by who bought it), `ENVIO` (old whole-package reviews, only read, edited or deleted, never created) and `EQUIPE` (image added by the team, no stars or text, out of the average). There is **one form**, `FeedbackModalComponent`, opened from the page, from `/compras` and from the envio card with the items of that package. `ESPERA_FEEDBACK` is the SQL rule for "delivered and still without feedback"; it reaches the client as `ItemEnvio.esperaFeedback` in `/api/envios`. The first feedback of a package moves the envio to `FEEDBACK_FEITO`. The author edits and deletes; the team can only hide it (`oculto_em`: out of the gallery and the average, still visible to the author and under the "ocultos" filter) and delete its own images. Never copy the comment into events, audit rows or notifications: the author can change or delete it. Photos (PNG/JPEG/WebP, 4 MB) go through `lerImagens()` / `semMetadados()` ([server/imagem.ts](server/imagem.ts)), which keeps only the JPEG orientation; bigger ones are reduced in the browser by `prepararImagem()` ([imagem.ts](src/app/lib/imagem.ts)).

### dori.club (joiner shop e social)

The part of the platform that belongs to **no community** ([club.ts](src/app/lib/club.ts)): same login, same profile, open to every account whatever community or role is open (also without a community). The only way in is the "dori.club" button in the photo menu, never the nav. In `/club/*` the shell changes (`noClub` in the layout): its own navigation (`navClub`: joiner shop, social, comunidades, meu perfil, voltar), KNODORI logo, no community chat icon; a profile opened from there stays in it. Old `/shopping` links redirect. Its notices have `comunidade_id` null, so opening one never switches community. Besides the ads of repasses and the list of communities (public data only), never put data of a community here.

**Joiner shop**: `/club/shop` ([joiner-shop](src/app/components/club/joiner-shop/joiner-shop.component.ts)) lists personal items people sell to each other on the whole platform; the same `AnuncioCardComponent` shows them on the seller's profile (`PerfilAnunciosComponent`). Server: [server/anuncios.ts](server/anuncios.ts); types in [anuncios.ts](src/app/lib/anuncios.ts). The shop lists short cards (`[resumido]`: category, name, price, status, seller, interest) and opens the full `AnuncioCardComponent` in a dialog, where the seller manages the ad and the admin moderates it. An ad is a `SET` (one price, 2+ items) or `UNITARIO` (one price per item); the state (`DISPONIVEL`, `RESERVADO`, `VENDIDO`) lives in `anuncio_itens.status` and a set changes as a whole. **The sale happens outside the app**: no claim, payment, receipt or envio, and it never enters any sum. `AVISO_VENDA` (who sells and who buys handle all of it; neither KNODORI nor the communities are responsible) shows on the page, in the ad form and in the interest dialog. `VISIVEL` is the one SQL rule for who sees an ad and its photos: a fully sold one shows only to its author, a hidden one also to the platform admin. Any GOM or joiner account advertises; **only the platform admin** hides an ad (the author is notified) or shows it again, and she neither advertises nor buys. With a private profile the ads stay in the joiner shop and leave the profile. Never copy the title or text into audit rows.

**Repasse anunciado**: from an item in `/compras` (`AnunciarRepasseComponent`) a joiner advertises the repasse of something she bought in a community: `POST /api/anuncios/repasse`, one ad per item, linked by `anuncios.ceg_item_id` or `pedido_id`; the name comes from the record and only value, description, photos and contact can be edited. It is in the shop only while the item can really be passed on (`REPASSE_VALE`, from `PODE_REPASSAR` in [server/repasses.ts](server/repasses.ts), the one rule for that); otherwise only the author sees it, marked `fora`. The card shows the community; its CEG and stage go only to who takes part in it. Only participants can show interest: the others get "entrar e ver o item" (or the code, if locked), which opens `/vitrine?repasse=<ad>`, where "repasses de joiners" lists the ads of that community. Ownership still changes only through the usual repasse, and the ad follows it by itself (requested → `RESERVADO`, refused or cancelled → `DISPONIVEL`, confirmed → `VENDIDO`).

**Interest** ("tenho interesse", `anuncio_interesses`, one per person and ad, `POST/DELETE /api/anuncios/:id/interesse`): the person picks the items and leaves her phone and/or another contact, which only the author receives (`Anuncio.interesses`); the author is notified (`/club/shop?ver=meus`) and gets in touch. It reserves nothing.

**Social**: `/club/social` ([social](src/app/components/club/social/social.component.ts), [server/social.ts](server/social.ts)) lists the public profiles of the whole platform, searched and paged on the server. Private profiles, platform admins and the viewer herself are left out, and only what is already public goes in the answer.

**Visibility** (`users.perfil_privado`, `users.telefone_visivel`) is changed only in `/preferencias` ("quem vê você", `#visibilidade`) and holds for the whole platform. The phone is off by default, with no age rule; when on it shows on the profile (`PerfilPublico.telefone`) and in every ad. The team always has the phone of its joiners in `comunidade.contato`.

### Tutorial guiado

A tour over the real screens, per role. Topics (`assuntos`) and steps are data in [tutorial.ts](src/app/lib/tutorial.ts) (also used by the server to validate ids); [TutorialService](src/app/services/tutorial.service.ts) runs it and [TutorialComponent](src/app/components/tutorial/tutorial.component.ts) (mounted in `app.html`) highlights the target and blocks the page below. **When a screen, route or navigation item changes, review its step.** Targets are `data-tutorial="..."` attributes in the templates; prefer elements that exist on an empty screen. Navigation items already have `nav:/path`: a step without a visible target highlights its route's item, or the menu button (`nav:mais`). Never make a step open a conversation or anything else that writes data.

Progress lives in the account (`tutoriais`, one row per account **and role**; `PUT /api/auth/tutorial`, [server/tutorial.ts](server/tutorial.ts)) and reaches the client as `AuthUser.tutorial`. No row = never opened: it opens by itself once, on `/inicio`, so an account sees each tour the first time it opens a community with that role. It waits while a joiner's community registration is pending. Only the whole tour stores where it stopped (`passo`): "continuar" is in the avatar menu and in `/preferencias`, where each topic can also be replayed.

### Financeiro, cobranças & extrato

Server: [server/financeiro.ts](server/financeiro.ts); types and pure texts in [financeiro-types.ts](src/app/lib/financeiro-types.ts). Everything is summed from the records through the views `vw_compras` and `vw_debitos` — no estimated numbers. GOM (`CobrancasService`): `GET /api/devedores` (who owes what), `GET /api/financeiro` (received / to receive / open CEGs) and `POST /api/cobrancas`, which only takes the debt ids (the server sums the value, refuses debts already paid and a second charge within a minute) and notifies the joiner. The WhatsApp message is sent by the GOM herself through a `wa.me` link; the button appears only for a joiner who opted in. Joiner (`ExtratoService`): `/financeiro` (the old `/extrato` redirects) reads `GET /api/extrato` with paid purchases, pending payments and freights. Each `Pendencia` says how it is paid (`pagar`: receipt context + ref) and which receipts are being checked; freight and fees of the same caixa are a single payment (`COBRANCA_CAIXA`), although `vw_debitos` keeps them apart (as it does the late fee, `ATRASO`); the national freight has no value (`valor_cents` null, `Debito.valor` undefined): it can be charged and paid like any debt, is shown as "valor combinado com a equipe" and stays out of the sums (use `somaDebitos` / `textoTotal`); the dashboard's "total movimentado" uses the same total. The "liberar pagamento" text on `/financeiro` replaces the payment confirmation notice (`mensagem` in `POST /api/pedidos/:id/status`).

**Disparo de pagamento liberado**: `DisparoModalComponent` ("avisar joiners" on `/membros`) → `POST /api/cobrancas/disparo` (up to `MAX_POR_DISPARO` per call; the client splits). Everyone selected gets the app notice; only joiners who opted in (`users.whatsapp_pagamentos_em`, off by default, toggle in `/preferencias`, needs a phone) are messaged privately, through the WhatsApp Cloud API ([server/whatsapp.ts](server/whatsapp.ts), approved template) when configured. Without it, or if Meta refuses, the result is `MANUAL` and the GOM opens a `wa.me` link. WhatsApp groups can't be automated: the modal offers a ready text without names or values (`mensagemGrupo`).

### Repasses de claim (joiner → joiner)

Server: [server/repasses.ts](server/repasses.ts); client `RepassesService` ([repasses.service.ts](src/app/services/repasses.service.ts)); types in [repasse-types.ts](src/app/lib/repasse-types.ts). Works for Mercari orders (`repasses.pedido_id`) and items of CEGs and avulsos (`repasses.ceg_item_id`); what differs between them is in `ALVOS`. The joiner opens `SolicitarRepasseModal` from an item in Minhas Compras (item already defined → destination joiner's exact @, limited to joiners of the same community (`GET /api/joiners/:username`) → payment confirmation); only paid items, out of an envio and without a pending request can be passed on, and an item with a pending request can't enter an envio or go back to unpaid. The GOM gets a notification and reviews requests in the "fila de repasses" section of the CEGs page ([fila-repasses](src/app/components/gom/gerenciamento-cegs/fila-repasses/fila-repasses.component.ts), consolidated or per CEG). Confirming changes the item's owner in the same transaction (the order's `joiner_id`, or the confirmed claim with the new person's profile snapshot; the sender's receipts stay with the sender) and notifies the destination joiner. While a request is pending the team can refuse it (`/recusar`, mandatory reason, sent to who asked) and who asked can cancel it (`/cancelar`); both free the item and keep the owner. `repasses.decidido_em` / `decidido_por_id` hold any decision. The per-CEG "pagamentos" modal (`PagamentosModalComponent`) is a different thing: a read-only sum per joiner from `vw_compras` (`GET /api/ceg-pagamentos`); payments are marked item by item in the claims modal, or on `/fila` for a caixa. The table `ceg_pagamentos` is no longer written to.

### Notificações

Only the server creates notifications: together with each action (`notificar` / `notificarEquipe` / `notificarAdmins` in [server/comum.ts](server/comum.ts), one row per person, always with a `TipoNotificacao` and the route to open) or by time ([server/alertas.ts](server/alertas.ts), Cron Trigger every minute: caixa consolidation deadline, envio stuck in `AGUARDANDO` > 24 h, frete deadline; each once, keyed in `alertas_enviados`). Under `wrangler dev` the cron only runs when `/cdn-cgi/handler/scheduled` is called. CEG status changes and posts notify every joiner of the CEG (`notificarJoinersDaCeg`, view `vw_joiners_da_ceg`).

[server/notificacoes.ts](server/notificacoes.ts): `GET /api/notificacoes` (latest 300 of the account for its current role, without `MENSAGEM`: chat messages keep their row only for the push and count only on the messages icon), `POST /api/notificacoes/lidas` and `/limpar` (`{ ids }`; limpar only removes read ones). A row with `user_id` null belongs to a whole role, and each account's read/clear state is in `notification_reads`. Client: `NotificacoesService` ([notificacoes.service.ts](src/app/services/notificacoes.service.ts)) polls every 30 s; types and tabs (`CATEGORIA_DO_TIPO`) in [notificacoes-types.ts](src/app/lib/notificacoes-types.ts). The bell opens `CentralNotificacoesComponent` (bottom sheet on phones, panel under the bell from `lg`): tabs with unread counts, incremental list, tap → mark read + navigate. New notifications during the session trigger a short vibration + soft tone (toggle in `localStorage` `knodori-notif-feedback`).

**Push**: `notifications` is the queue. Every new row has `push_em` null, and `enviarPushes()` ([server/push.ts](server/push.ts)) sends it after each successful non-GET request (`waitUntil`) and from the cron, once each; so a new notification needs no push code. [server/webpush.ts](server/webpush.ts) has the encryption (RFC 8291) and VAPID signing. The link always goes through `/abrir` ([abrir.page](src/app/pages/abrir/abrir.page.ts)), which switches to the notice's account and community before opening it. One device has one row per account (`endpoint, user_id`). A subscription belongs to the session (`sessao_id`, cascade): logging out, resetting the password or being suspended turns it off. Only known push services are accepted as endpoints. Client: `PushService` ([push.service.ts](src/app/services/push.service.ts)) + `public/push-sw.js` (push only, no cache); the toggle is in `/preferencias` (`AvisosSettingsComponent`).

### Mensagens diretas

Server: [server/mensagens.ts](server/mensagens.ts); client `MensagensService` ([mensagens.service.ts](src/app/services/mensagens.service.ts)); types and limits in [mensagens-types.ts](src/app/lib/mensagens-types.ts). One conversation per joiner and community (`conversas.comunidade_id`), created by the first message; the whole team writes as the dona and `enviado_por_id` keeps who wrote it. In the API a conversation is identified by **the other side** (`/api/conversas/:lado/mensagens`, `/lidas`): the joiner's id for the team, the community's id for the joiner. A joiner who left the community keeps the history read-only. An admin with items talks to the team like any joiner; the dona has no conversation with her own community. Messages can cite a Mercari order of that joiner and carry up to 4 images (4 MB each, checked by content, in R2, served by `GET /api/mensagens/imagens/:id` to the two sides only). Sending and polling are described in Chats. Reading it also marks its notice as read; there is one unread notice per conversation.

The screen logic is in `ChatDireto` ([chat-direto.ts](src/app/services/chat-direto.ts)), which `MensagensService` and `SuporteService` extend, and in `CaixaConversasComponent` (list + open conversation; the screen provides `CHAT_DIRETO`).

### Suporte (conta ↔ administração)

`/suporte`: each account talks to the platform admins about the **platform**, one conversation per account (`suporte_mensagens.conta_id`), unrelated to any community; the open community or role doesn't matter. Server: [server/suporte.ts](server/suporte.ts) (`/api/suporte/:conta/...`: an account only opens its own, any admin opens all); up to 4 images, same rules as the direct messages. GOM and joiner open it in the photo menu (the count of unread answers is on the photo); admins have it in the header's chat icon, and `/inicio` lists who is waiting for an answer. The account sees "KNODORI", never which admin answered. Deleting the account deletes the whole conversation.

### Comprovantes de pagamento

Every payment needs a receipt: claim items (`CegItem.comprovantes`), Mercari orders (`SolicitacaoGOM.comprovantes`; reaching `PAGO` requires one), frete + taxas of a CEG or caixa (`CobrancaDaJoiner.comprovantes`, confirmed in the CEG's detail panel), envio frete and repasses (`SolicitacaoRepasse.comprovante`). Type/validation in [comprovante.ts](src/app/lib/comprovante.ts): only `image/png`, `image/jpeg`, `image/webp`, `application/pdf`, up to 25 MB, checked again on the server by content. Ask for one with `await ComprovanteService.pedir({ titulo, valor?, existentes?, confirmar? })` ([comprovante.service.ts](src/app/shared/comprovante/comprovante.service.ts)) — a single `<app-comprovante-dialog>` in `app.html` (z-60, like the confirm popup). With `existentes` (the joiner's receipts) the GOM can confirm without a new file. Show receipts with `<app-comprovante-chip [comprovante] [compacto]>` (preview, open, download) on both sides. In a CEG the team sees them through `<app-ver-comprovantes>` (button with all files, "marcar como pago"); `aguardaConferencia(item)` marks what is still to be checked, counted on the closed CEG card. The dialog resolves with `arquivo` (a `File`), sent as multipart through the Worker to R2 (binding `ARQUIVOS`, simulated locally by wrangler): `POST /api/comprovantes/:contexto/:ref`; `GET /api/comprovantes/:id` checks on every download that the account is the joiner of that payment or the team of its community ([server/comprovantes.ts](server/comprovantes.ts)).

### Admin

API in [server/admin.ts](server/admin.ts) (users, status, role, metrics, system) and [server/moderacao.ts](server/moderacao.ts); client `UsuariosService` / `ModeracaoService`. In [controle-usuarios](src/app/components/admin/controle-usuarios/controle-usuarios.component.ts), changing a role opens `RoleChangeDialog`: the admin's own password is checked **on the server** (`POST /api/admin/usuarios/:id/role`, rate limited by `LIMITES.senhaConta`). The select is controlled: `(change)` reverts the DOM value until confirmed. `/comunidades` ([comunidades-ativas](src/app/components/admin/comunidades-ativas/comunidades-ativas.component.ts), `GET /api/admin/comunidades-ativas`) lists the communities with counts of joiners, admins and open CEGs and who is responsible. It is read-only on purpose: only the GOM manages a community; the admin can only open a support conversation with her. Admin accounts can't be demoted or suspended through the API. Becoming a GOM without a team creates a community (dona), and her joiner communities stay; leaving GOM erases nothing: the rows in `comunidade_membros` stay without effect (every query on the team must check `users.role = 'GOM'`) and work again when the account is GOM again. `GlobalUser.vinculos` lists the account's role in each community (`pausado` = team row without GOM access), shown under the name on `/usuarios`. Metrics are computed from paid orders and claims; logs have no source yet and show an empty state. API keys only expose `key_prefix`.

### Errors

`AppErrorHandler` (global `ErrorHandler`) logs, reports to Lovable (`lib/lovable-error-reporting.ts`) and switches the root view to the "esta página não carregou" screen. A tab opened before a deploy asks for chunks that no longer exist: `atualizarSeAntiga()` ([versao.ts](src/app/lib/versao.ts)) compares its `main-*.js` with the published one and, if it changed, loads the page the person was going to in the new version instead of showing the error (at most once a minute). Unknown routes render `NotFoundPage`.

### Charts

The Admin › Métricas charts (formerly Recharts) were removed during the Angular migration; only the KPI cards remain. Choosing a chart library is pending.

### Prettier Config

100-character line width, double quotes, trailing commas everywhere, semicolons on; `*.html` uses the `angular` parser. Run `npm run format` before committing.
