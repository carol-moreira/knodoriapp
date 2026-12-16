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

import { calcularPreco, PricingInputSchema } from "./pricing-engine";

// `Env` (bindings DB e ASSETS) vem de worker-configuration.d.ts, gerado por `npx wrangler types`.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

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
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    try {
      // POST /api/pricing — antes era a server function calcularPrecoFn
      if (url.pathname === "/api/pricing") {
        if (request.method !== "POST") return json({ message: "método não permitido." }, 405);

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

      // GET /api/cegs?comunidade=<id> — primeira rota lendo o D1
      if (url.pathname === "/api/cegs") {
        if (request.method !== "GET") return json({ message: "método não permitido." }, 405);
        const comunidade = url.searchParams.get("comunidade");
        if (!comunidade) return json({ message: "informe ?comunidade=<id>." }, 400);
        const { results } = await env.DB.prepare(
          "SELECT * FROM vw_cegs WHERE comunidade_id = ? ORDER BY criado_em DESC",
        )
          .bind(comunidade)
          .all<CegRow>();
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
