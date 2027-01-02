import { inject } from "@angular/core";
import { Router, type Route, type Routes } from "@angular/router";
import type { UserRole } from "@/lib/auth";
import type { PerfilPage } from "./pages/perfil/perfil.page";
import { paraRoles } from "./services/acesso.guard";
import type { RouteSeo } from "./services/seo-title.strategy";

/**
 * Rotas da aplicação (antes: file-based routing do TanStack Router em src/routes).
 *
 * - `title` + `data.seo` substituem o `head()` de cada rota.
 * - Os mocks passados como props no React vão em `data` e chegam aos inputs dos
 *   componentes via `withComponentInputBinding()` (ver app.config.ts).
 * - Os caminhos não dizem o role. Cada `area()` declara as rotas de um role: o `canMatch` escolhe
 *   a tela (o mesmo caminho pode existir em mais de uma área) e, se nenhuma servir, cai no 404.
 *   É só experiência de uso: quem protege os dados é o Worker.
 */

const seo = (description: string, og?: { title: string; description: string }): RouteSeo => ({
  description,
  ogTitle: og?.title,
  ogDescription: og?.description,
});

/** Rotas de um role. RoleGuardPage reage se a sessão cair ou o role mudar com a tela aberta. */
const area = (roles: readonly UserRole[], children: Routes): Route => ({
  path: "",
  data: { roles },
  loadComponent: () => import("./pages/role-guard/role-guard.page").then((m) => m.RoleGuardPage),
  children: children.map((r) => ({ ...r, canMatch: [paraRoles(...roles)] })),
});

/** URL antiga (com o role no caminho) → nova, preservando query params e fragmento. */
const antiga = (path: string, nova: string): Route => ({
  path,
  pathMatch: "full",
  redirectTo: ({ queryParams, fragment }) =>
    inject(Router).createUrlTree([nova], { queryParams, fragment: fragment ?? undefined }),
});

const TITULO_LEGAL = {
  termos: "termos de uso",
  privacidade: "política de privacidade",
  "termo-gom": "termo para GOMs",
};

export const routes: Routes = [
  {
    path: "",
    pathMatch: "full",
    loadComponent: () =>
      import("./pages/root-redirect/root-redirect.page").then((m) => m.RootRedirectPage),
  },
  {
    path: "login",
    title: "entrar · KNODORI",
    data: { seo: seo("entre ou crie sua conta na KNODORI.") },
    loadComponent: () => import("./pages/login/login.page").then((m) => m.LoginPage),
  },
  {
    path: "abrir",
    title: "abrindo · KNODORI",
    loadComponent: () => import("./pages/abrir/abrir.page").then((m) => m.AbrirPage),
  },
  {
    path: "esqueci-senha",
    title: "recuperar senha · KNODORI",
    data: { seo: seo("receba um link para criar uma nova senha.") },
    loadComponent: () =>
      import("./pages/esqueci-senha/esqueci-senha.page").then((m) => m.EsqueciSenhaPage),
  },
  {
    path: "redefinir-senha",
    title: "nova senha · KNODORI",
    data: { seo: seo("crie uma nova senha para a sua conta.") },
    loadComponent: () =>
      import("./pages/redefinir-senha/redefinir-senha.page").then((m) => m.RedefinirSenhaPage),
  },
  {
    path: "onboarding",
    title: "configure seu perfil · KNODORI",
    data: { seo: seo("personalize seu perfil para começar.") },
    loadComponent: () => import("./pages/onboarding/onboarding.page").then((m) => m.OnboardingPage),
  },
  ...(["termos", "privacidade", "termo-gom"] as const).map((pagina) => ({
    path: pagina,
    title: `${TITULO_LEGAL[pagina]} · KNODORI`,
    data: { pagina, seo: seo(`${TITULO_LEGAL[pagina]} da KNODORI.`) },
    loadComponent: () =>
      import("./pages/documento-legal/documento-legal.page").then((m) => m.DocumentoLegalPage),
  })),
  // ── Qualquer pessoa logada ───────────────────────────────────────────────
  area(
    ["ADMIN", "GOM", "JOINER"],
    [
      {
        path: "perfil/:username",
        title: "perfil · KNODORI",
        data: { seo: seo("perfil na KNODORI.") },
        canDeactivate: [(p: PerfilPage) => p.podeSair()],
        loadComponent: () => import("./pages/perfil/perfil.page").then((m) => m.PerfilPage),
      },
      {
        path: "acesso",
        title: "onde entrar · KNODORI",
        data: { seo: seo("escolha a comunidade ou a conta para entrar.") },
        loadComponent: () => import("./pages/acesso/acesso.page").then((m) => m.AcessoPage),
      },
      // dori.club: da plataforma inteira, seja qual for a comunidade aberta
      {
        path: "club/shop",
        title: "joiner shop · dori.club",
        data: { seo: seo("itens pessoais à venda na KNODORI inteira.") },
        loadComponent: () =>
          import("./components/club/joiner-shop/joiner-shop.component").then(
            (m) => m.JoinerShopComponent,
          ),
      },
      {
        path: "club/social",
        title: "social · dori.club",
        data: { seo: seo("as pessoas da KNODORI e o que elas colecionam.") },
        loadComponent: () =>
          import("./components/club/social/social.component").then((m) => m.SocialComponent),
      },
      {
        path: "club/comunidades",
        title: "comunidades · dori.club",
        data: { seo: seo("as comunidades da KNODORI, para entrar em quantas quiser.") },
        loadComponent: () =>
          import("./components/club/comunidades/comunidades.component").then(
            (m) => m.ComunidadesComponent,
          ),
      },
      {
        path: "preferencias",
        title: "preferências · KNODORI",
        data: { seo: seo("avisos, senha e dados da sua conta.") },
        loadComponent: () =>
          import("./pages/preferencias/preferencias.page").then((m) => m.PreferenciasPage),
      },
      {
        path: "calculadora",
        title: "calculadora · KNODORI",
        data: {
          seo: seo("converta won, iene, dólar e rupia para real rapidinho.", {
            title: "calculadora · KNODORI",
            description: "conversor de moedas para joiners de CEG.",
          }),
        },
        loadComponent: () =>
          import("./components/currency-calculator/currency-calculator.component").then(
            (m) => m.CurrencyCalculatorComponent,
          ),
      },
    ],
  ),

  // ── GOM e joiner ─────────────────────────────────────────────────────────
  area(
    ["GOM", "JOINER"],
    [
      {
        path: "feedbacks",
        title: "feedbacks · KNODORI",
        data: { seo: seo("como chegaram os itens da comunidade.") },
        loadComponent: () =>
          import("./components/feedbacks/galeria-feedbacks/galeria-feedbacks.component").then(
            (m) => m.GaleriaFeedbacksComponent,
          ),
      },
      {
        path: "suporte",
        title: "suporte · KNODORI",
        data: { seo: seo("fale com a administração da KNODORI sobre a plataforma.") },
        loadComponent: () =>
          import("./components/suporte/meu-suporte/meu-suporte.component").then(
            (m) => m.MeuSuporteComponent,
          ),
      },
    ],
  ),

  // ── ADMIN ────────────────────────────────────────────────────────────────
  area(
    ["ADMIN"],
    [
      {
        path: "sistema",
        title: "sistema · super admin · KNODORI",
        data: {
          seo: seo("painel de super administração: gerenciamento global de GOMs, joiners e CEGs.", {
            title: "super admin · KNODORI",
            description: "gerenciamento global do sistema.",
          }),
        },
        loadComponent: () =>
          import("./components/super-admin-panel/super-admin-panel.component").then(
            (m) => m.SuperAdminPanelComponent,
          ),
      },
      {
        path: "inicio",
        title: "admin · KNODORI",
        data: { seo: seo("painel de administração global do sistema.") },
        loadComponent: () =>
          import("./components/dashboards/admin-dashboard/admin-dashboard.component").then(
            (m) => m.AdminDashboardComponent,
          ),
      },
      {
        path: "metricas",
        title: "métricas · KNODORI",
        data: { seo: seo("métricas globais de faturamento e engajamento.") },
        loadComponent: () =>
          import("./components/admin/metricas-globais/metricas-globais.component").then(
            (m) => m.MetricasGlobaisComponent,
          ),
      },
      {
        path: "usuarios",
        title: "contas · KNODORI",
        data: {
          seo: seo("controle global de contas, roles, banimentos e pedidos das comunidades."),
        },
        loadComponent: () =>
          import("./components/admin/controle-usuarios/controle-usuarios.component").then(
            (m) => m.ControleUsuariosComponent,
          ),
      },
      {
        path: "comunidades",
        title: "comunidades · KNODORI",
        data: { seo: seo("comunidades da plataforma, com joiners, admins e responsável.") },
        loadComponent: () =>
          import("./components/admin/comunidades-ativas/comunidades-ativas.component").then(
            (m) => m.ComunidadesAtivasComponent,
          ),
      },
      {
        path: "suporte",
        title: "suporte · KNODORI",
        data: { seo: seo("dúvidas e problemas relatados sobre a plataforma.") },
        loadComponent: () =>
          import("./components/suporte/admin-suporte/admin-suporte.component").then(
            (m) => m.AdminSuporteComponent,
          ),
      },
      {
        path: "configuracoes",
        title: "configurações · KNODORI",
        data: {
          seo: seo("status do banco de dados, logs e chaves de API."),
        },
        loadComponent: () =>
          import("./components/admin/configuracoes-core/configuracoes-core.component").then(
            (m) => m.ConfiguracoesCoreComponent,
          ),
      },
    ],
  ),

  // ── GOM ──────────────────────────────────────────────────────────────────
  area(
    ["GOM"],
    [
      {
        path: "inicio",
        title: "painel GOM · KNODORI",
        data: { seo: seo("painel para GOMs: CEGs, pedidos mercari e joiners da comunidade.") },
        loadComponent: () =>
          import("./components/dashboards/gom-dashboard/gom-dashboard.component").then(
            (m) => m.GomDashboardComponent,
          ),
      },
      {
        path: "cegs",
        title: "CEGs · KNODORI",
        data: { seo: seo("gestão das suas CEGs.") },
        loadComponent: () =>
          import("./components/gom/gerenciamento-cegs/gerenciamento-cegs.component").then(
            (m) => m.GerenciamentoCegsComponent,
          ),
      },
      {
        path: "itens",
        title: "banco de itens · KNODORI",
        data: { seo: seo("cadastre itens um a um e atrele cada um a uma CEG.") },
        loadComponent: () =>
          import("./components/gom/banco-itens/banco-itens.component").then(
            (m) => m.BancoItensComponent,
          ),
      },
      {
        path: "meus-itens",
        title: "meus itens · KNODORI",
        data: { seo: seo("os seus itens na comunidade, com o que falta pagar.") },
        loadComponent: () =>
          import("./components/gom/meus-itens/meus-itens.component").then(
            (m) => m.MeusItensComponent,
          ),
      },
      {
        path: "claims",
        title: "claims · KNODORI",
        data: { seo: seo("salas de claims: chat da rodada e moderação dos claims.") },
        loadComponent: () =>
          import("./components/claims/gom-claims/gom-claims.component").then(
            (m) => m.GomClaimsComponent,
          ),
      },
      {
        path: "financeiro",
        title: "financeiro · KNODORI",
        data: { seo: seo("resumo financeiro das suas CEGs.") },
        loadComponent: () =>
          import("./pages/gom-financeiro/gom-financeiro.page").then((m) => m.GomFinanceiroPage),
      },
      {
        path: "fila",
        title: "fila mercari · KNODORI",
        data: { seo: seo("gerencie os pedidos mercari e acompanhe o status das solicitações.") },
        loadComponent: () => import("./pages/gom-fila/gom-fila.page").then((m) => m.GomFilaPage),
      },
      {
        path: "envios",
        title: "envios nacionais · KNODORI",
        data: { seo: seo("frete, pagamento, postagem e entrega dos envios nacionais.") },
        loadComponent: () =>
          import("./components/envios/gom-envios/gom-envios.component").then(
            (m) => m.GomEnviosComponent,
          ),
      },
      {
        path: "mensagens",
        title: "mensagens · KNODORI",
        data: {
          seo: seo("converse com joiners da comunidade sobre pedidos, pagamentos e caixas."),
        },
        loadComponent: () =>
          import("./components/mensagens/gom-mensagens/gom-mensagens.component").then(
            (m) => m.GomMensagensComponent,
          ),
      },
      {
        path: "membros",
        title: "joiners · KNODORI",
        data: { seo: seo("gestão de joiners e histórico de pedidos.") },
        loadComponent: () =>
          import("./components/gom/gestao-joiners/gestao-joiners.component").then(
            (m) => m.GestaoJoinersComponent,
          ),
      },
      {
        path: "ajustes",
        title: "ajustes da comunidade · KNODORI",
        data: { seo: seo("taxas, comunidade e admins.") },
        loadComponent: () =>
          import("./components/gom/ajustes/ajustes.component").then((m) => m.AjustesComponent),
      },
    ],
  ),

  // ── JOINER ───────────────────────────────────────────────────────────────
  area(
    ["JOINER"],
    [
      {
        path: "inicio",
        title: "minha área · KNODORI",
        data: { seo: seo("sua área de joiner: pedidos, pagamentos e perfil.") },
        loadComponent: () =>
          import("./components/dashboards/joiner-dashboard/joiner-dashboard.component").then(
            (m) => m.JoinerDashboardComponent,
          ),
      },
      {
        path: "compras",
        title: "minhas compras · KNODORI",
        data: { seo: seo("acompanhe seus pedidos em andamento.") },
        loadComponent: () =>
          import("./components/joiner/minhas-compras/minhas-compras.component").then(
            (m) => m.MinhasComprasComponent,
          ),
      },
      {
        path: "cegs",
        title: "minhas CEGs · KNODORI",
        data: { seo: seo("status, itens e novidades das CEGs que você participa.") },
        loadComponent: () =>
          import("./components/joiner/minhas-cegs/minhas-cegs.component").then(
            (m) => m.MinhasCegsComponent,
          ),
      },
      {
        path: "vitrine",
        title: "vitrine · KNODORI",
        data: { seo: seo("CEGs abertas das suas comunidades — dê claim direto nos itens.") },
        loadComponent: () =>
          import("./components/joiner/vitrine-cegs/vitrine-cegs.component").then(
            (m) => m.VitrineCegsComponent,
          ),
      },
      {
        path: "claims",
        title: "claims · KNODORI",
        data: { seo: seo("dê claim nos itens das CEGs direto pelo chat da rodada.") },
        loadComponent: () =>
          import("./components/claims/joiner-claims/joiner-claims.component").then(
            (m) => m.JoinerClaimsComponent,
          ),
      },
      {
        path: "envios",
        title: "envios · KNODORI",
        data: {
          seo: seo("peça o envio nacional dos itens que já chegaram e acompanhe o rastreio."),
        },
        loadComponent: () =>
          import("./components/envios/joiner-envios/joiner-envios.component").then(
            (m) => m.JoinerEnviosComponent,
          ),
      },
      {
        path: "mensagens",
        title: "mensagens · KNODORI",
        data: { seo: seo("fale com a equipe da comunidade sobre pedidos, pagamentos e caixas.") },
        loadComponent: () =>
          import("./components/mensagens/joiner-mensagens/joiner-mensagens.component").then(
            (m) => m.JoinerMensagensComponent,
          ),
      },
      {
        path: "financeiro",
        title: "financeiro · KNODORI",
        data: { seo: seo("pague o que está em aberto e veja o que já foi pago.") },
        loadComponent: () =>
          import("./components/joiner/extrato-individual/extrato-individual.component").then(
            (m) => m.ExtratoIndividualComponent,
          ),
      },
    ],
  ),

  // ── URLs antigas ─────────────────────────────────────────────────────────
  antiga("admin", "/inicio"),
  antiga("admin/metricas", "/metricas"),
  antiga("admin/usuarios", "/usuarios"),
  antiga("admin/configuracoes", "/configuracoes"),
  antiga("mercari", "/calculadora"),
  antiga("gom", "/inicio"),
  antiga("gom/cegs", "/cegs"),
  antiga("gom/itens", "/itens"),
  antiga("gom/claims", "/claims"),
  antiga("gom/financeiro", "/financeiro"),
  antiga("gom/fila", "/fila"),
  antiga("gom/envios", "/envios"),
  antiga("gom/mensagens", "/mensagens"),
  antiga("gom/ajustes", "/ajustes"),
  antiga("gom/joiners", "/membros"),
  antiga("gom/taxas", "/ajustes"),
  antiga("joiner", "/inicio"),
  antiga("joiner/compras", "/compras"),
  antiga("joiner/cegs", "/cegs"),
  antiga("joiner/vitrine", "/vitrine"),
  antiga("joiner/claims", "/claims"),
  antiga("joiner/envios", "/envios"),
  antiga("joiner/mensagens", "/mensagens"),
  antiga("joiner/extrato", "/financeiro"),
  antiga("extrato", "/financeiro"),
  antiga("shopping", "/club/shop"),
  antiga("club", "/club/shop"),

  // ── 404 ──────────────────────────────────────────────────────────────────
  {
    path: "**",
    title: "page not found · KNODORI",
    loadComponent: () => import("./pages/not-found/not-found.page").then((m) => m.NotFoundPage),
  },
];
