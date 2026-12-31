/**
 * Cloudflare Worker — servidor da KNODORI.
 *
 * O app Angular é um build estático servido pelo binding ASSETS (ver wrangler.jsonc,
 * com fallback de SPA). Este Worker só é executado para /api/* e mantém no servidor
 * a lógica que não pode ir para o navegador (tabela de taxas do cartão, markups).
 *
 * On Cloudflare Workers, env binds at REQUEST time — leia variáveis de ambiente
 * dentro do handler, nunca no escopo do módulo.
 */

import { rotasAdmin } from "./admin";
import { enviarAlertas } from "./alertas";
import { rotasAuth } from "./auth/rotas";
import { rotasAtraso } from "./atraso";
import { rotasAvulsos } from "./avulsos";
import { rotasCegs } from "./cegs";
import { abrirRodadas, rotasClaims } from "./claims";
import { rotasCobrancasCeg } from "./cobrancas-ceg";
import { rotasComprovantes } from "./comprovantes";
import { comunidadeDaJoiner, rotasComunidade, taxasDaComunidade } from "./comunidade";
import { ErroHttp, corpo, erro, json, origemPermitida, type WorkerEnv } from "./http";
import { calcularPreco, PricingInputSchema } from "./pricing-engine";
import { limparTentativas } from "./auth/limite";
import { rotasCadastroComunidade } from "./cadastro-comunidade";
import { rotasEntrada } from "./entrada";
import { rotasEnvios } from "./envios";
import { rotasFeedbacks } from "./feedbacks";
import { rotasAnuncios } from "./anuncios";
import { rotasSocial } from "./social";
import { rotasFinanceiro } from "./financeiro";
import { rotasItens } from "./itens";
import { rotasItensEmMassa } from "./itens-em-massa";
import { rotasItensDaEquipe } from "./itens-da-equipe";
import { abrirLogo, rotasLogos } from "./logos";
import { rotasMensagens } from "./mensagens";
import { rotasMensagensProntas } from "./mensagens-prontas";
import { rotasModeracao } from "./moderacao";
import { rotasNotificacoes } from "./notificacoes";
import { rotasPagamentos } from "./pagamentos";
import { rotasPedidos } from "./pedidos";
import { rotasPerfis } from "./perfis";
import { enviarPushes, rotasPush } from "./push";
import { rotasRepasses } from "./repasses";
import { excluirVencidas } from "./privacidade";
import { rotasSuporte } from "./suporte";
import { TODAS, despachar, rota, type Rota } from "./rotas";

// `Env` (bindings DB e ASSETS) vem de worker-configuration.d.ts, gerado por `npx wrangler types`;
// as variáveis do login com Google estão em `EnvAuth` (server/http.ts).

/** Rotas com sessão e role obrigatórios. As de /api/auth/* ficam em auth/rotas.ts. */
const ROTAS: Rota[] = [
  rota("POST", "/api/pricing", TODAS, async ({ request, db, user }) => {
    const dados = await corpo(request, PricingInputSchema);
    const comunidadeId =
      user.role === "JOINER" ? await comunidadeDaJoiner(db, user) : (user.comunidadeId ?? null);
    return json(calcularPreco(dados, await taxasDaComunidade(db, comunidadeId)));
  }),
  ...rotasCegs,
  ...rotasPerfis,
  ...rotasAdmin,
  ...rotasModeracao,
  ...rotasComunidade,
  ...rotasLogos,
  ...rotasItens,
  ...rotasItensDaEquipe,
  ...rotasItensEmMassa,
  ...rotasClaims,
  ...rotasAvulsos,
  ...rotasCobrancasCeg,
  ...rotasAtraso,
  ...rotasComprovantes,
  ...rotasPagamentos,
  ...rotasPedidos,
  ...rotasRepasses,
  ...rotasEnvios,
  ...rotasFeedbacks,
  ...rotasAnuncios,
  ...rotasSocial,
  ...rotasFinanceiro,
  ...rotasMensagens,
  ...rotasMensagensProntas,
  ...rotasSuporte,
  ...rotasNotificacoes,
  ...rotasEntrada,
  ...rotasCadastroComunidade,
  ...rotasPush,
];

export default {
  async fetch(request: Request, env: WorkerEnv, exec: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    try {
      // Qualquer outra rota: arquivos estáticos do Angular (SPA fallback no wrangler.jsonc)
      if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

      if (!origemPermitida(request, env, url)) return erro(403, "origem não permitida.");
      const resposta =
        (await abrirLogo(request, env, url)) ??
        (await rotasAuth(request, env, url, exec)) ??
        (await despachar(ROTAS, request, env, url)) ??
        erro(404, "não encontrado.");
      // A escrita pode ter criado notificações: manda os pushes sem segurar a resposta
      if (request.method !== "GET" && resposta.ok) {
        exec.waitUntil(enviarPushes(env).catch((e) => console.error("push", e)));
      }
      return resposta;
    } catch (error) {
      if (error instanceof ErroHttp) return erro(error.status, error.message);
      console.error(error);
      return erro(500, "erro interno no servidor.");
    }
  },

  /** Cron Trigger (a cada minuto, ver wrangler.jsonc): lembretes que dependem do tempo. */
  async scheduled(_evento: ScheduledController, env: WorkerEnv): Promise<void> {
    await Promise.allSettled([
      abrirRodadas(env.DB),
      enviarAlertas(env.DB),
      limparTentativas(env.DB),
      excluirVencidas(env),
    ]).then((rs) => rs.forEach((r) => r.status === "rejected" && console.error("cron", r.reason)));
    await enviarPushes(env, 5);
  },
};
