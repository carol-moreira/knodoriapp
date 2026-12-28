/** CEGs: leitura (vw_cegs). */

import { json } from "./http";
import { TODAS, comunidadeDaSessao, rota, type Ctx } from "./rotas";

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

/**
 * GET /api/cegs — CEGs visíveis para a usuária logada:
 *   GOM → as da própria comunidade · JOINER → as das comunidades em que participa · ADMIN → todas.
 */
async function listar({ db, user }: Ctx) {
  let consulta: D1PreparedStatement;
  if (user.role === "ADMIN") {
    consulta = db.prepare("SELECT * FROM vw_cegs ORDER BY criado_em DESC");
  } else if (user.role === "GOM") {
    consulta = db
      .prepare("SELECT * FROM vw_cegs WHERE comunidade_id = ? ORDER BY criado_em DESC")
      .bind(comunidadeDaSessao(user));
  } else {
    consulta = db
      .prepare(
        `SELECT * FROM vw_cegs WHERE comunidade_id IN
           (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)
         ORDER BY criado_em DESC`,
      )
      .bind(user.id);
  }
  const { results } = await consulta.all<CegRow>();
  return json(results.map(deRowCeg));
}

export const rotasCegs = [rota("GET", "/api/cegs", TODAS, listar)];
