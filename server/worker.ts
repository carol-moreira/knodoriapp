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

import { rotasAuth } from "./auth/rotas";
import { lerSessao } from "./auth/sessao";
import { erro, json, origemPermitida, type WorkerEnv } from "./http";
import { calcularPreco, PricingInputSchema } from "./pricing-engine";

// `Env` (bindings DB e ASSETS) vem de worker-configuration.d.ts, gerado por `npx wrangler types`;
// as variáveis do login com Google estão em `EnvAuth` (server/http.ts).

/** Linha da view vw_cegs, como o D1 devolve (snake_case). */
interface CegRow {
  id: string;
  codigo: string;
  comunidade_id: string;
  tipo: "CEG" | "CAIXA_MERCARI";
  nome: string;
  loja: string;
  prazo: string | null;
  status: string;
  moeda: string;
  qtd_itens: number;
  qtd_joiners: number;
}
/** Converte para o formato CegGOM que o Angular já usa (camelCase). */
const deRowCeg = (r: CegRow) => ({
  id: r.id,
  codigo: r.codigo,
  comunidadeId: r.comunidade_id,
  nome: r.nome,
  loja: r.loja,
  prazo: r.prazo ?? "",
  status: r.status,
  moeda: r.moeda,
  qtdItens: r.qtd_itens,
  qtdJoiners: r.qtd_joiners,
  ...(r.tipo === "CAIXA_MERCARI" ? { tipo: "CAIXA_MERCARI" as const } : {}),
});

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname.startsWith("/api/") && !origemPermitida(request, env, url)) {
        return erro(403, "origem não permitida.");
      }

      const auth = await rotasAuth(request, env, url);
      if (auth) return auth;

      // POST /api/pricing — antes era a server function calcularPrecoFn
      if (url.pathname === "/api/pricing") {
        if (request.method !== "POST") return erro(405, "método não permitido.");

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return json({ message: "JSON inválido." }, 400);
        }

        const parsed = PricingInputSchema.safeParse(body);
        if (!parsed.success) {
          return json({ message: parsed.error.issues[0]?.message ?? "entrada inválida." }, 400);
        }

        return json(await calcularPreco(parsed.data));
      }

      // GET /api/cegs — CEGs visíveis para a usuária logada:
      //   GOM → as da própria comunidade · JOINER → as das comunidades em que participa ·
      //   ADMIN → todas.
      if (url.pathname === "/api/cegs") {
        if (request.method !== "GET") return erro(405, "método não permitido.");
        const sessao = await lerSessao(request, env, url);
        if (!sessao) return erro(401, "sem sessão.");
        const { user } = sessao;

        let consulta: D1PreparedStatement;
        if (user.role === "ADMIN") {
          consulta = env.DB.prepare("SELECT * FROM vw_cegs ORDER BY criado_em DESC");
        } else if (user.role === "GOM") {
          if (!user.comunidadeId) return json([]);
          consulta = env.DB.prepare(
            "SELECT * FROM vw_cegs WHERE comunidade_id = ? ORDER BY criado_em DESC",
          ).bind(user.comunidadeId);
        } else {
          consulta = env.DB.prepare(
            `SELECT * FROM vw_cegs WHERE comunidade_id IN
               (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)
             ORDER BY criado_em DESC`,
          ).bind(user.id);
        }
        const { results } = await consulta.all<CegRow>();
        return json(results.map(deRowCeg));
      }

      if (url.pathname.startsWith("/api/")) return json({ message: "não encontrado." }, 404);

      // Qualquer outra rota: arquivos estáticos do Angular (SPA fallback no wrangler.jsonc)
      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error(error);
      return json({ message: "erro interno no servidor." }, 500);
    }
  },
};
