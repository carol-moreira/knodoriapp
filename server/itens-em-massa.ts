/**
 * Ações sobre vários itens de uma vez, a partir do banco de itens ou de uma CEG.
 *
 * Quem não pode receber a ação (item com claim, já pago…) fica de fora e volta em `ignorados`; os
 * outros mudam todos juntos, ou nenhum, se algo mudou entre a leitura e a gravação.
 */

import { z } from "zod";
import type { ResultadoEmMassa } from "../src/app/lib/banco-itens-types";
import { nomeDoGrupo } from "../src/app/lib/grupos";
import { MAX_TAGS, juntarTags } from "../src/app/lib/tags";
import { avisoDaVitrine } from "./avisos-vitrine";
import { etapaAoSair } from "./avulsos";
import { cegDaEquipe } from "./cegs";
import { auditar, brl, centavos, transacao } from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos } from "./imagem";
import { TagsSchema, categoria, desconto, dinheiro, grupo, grupoKpop } from "./itens";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

const base = {
  /** Ids do banco de itens. */
  ids: z.array(z.string().min(1).max(100)).min(1, "escolha pelo menos um item.").max(500),
  /** A partir de uma CEG: os itens têm de ser dela, e o valor é o daquela CEG. */
  cegId: z.string().max(100).optional(),
};
const Schema = z.discriminatedUnion("acao", [
  z.object({ ...base, acao: z.literal("TIRAR") }),
  z.object({ ...base, acao: z.literal("EXCLUIR") }),
  z.object({ ...base, acao: z.literal("VALOR"), valor: dinheiro }),
  /** Sobre o valor sem desconto; 0 tira o desconto. */
  z.object({ ...base, acao: z.literal("DESCONTO"), desconto }),
  z.object({ ...base, acao: z.literal("CATEGORIA"), categoria: categoria.nullable() }),
  z.object({ ...base, acao: z.literal("GRUPO"), grupo }),
  z.object({ ...base, acao: z.literal("GRUPO_KPOP"), grupoKpop }),
  z.object({
    ...base,
    acao: z.literal("TAGS"),
    tags: TagsSchema.refine((t) => t.length > 0, "escolha pelo menos uma tag."),
  }),
]);
type Dados = z.infer<typeof Schema>;

interface Linha {
  id: string;
  codigo: string;
  /** Chaves das fotos no R2, em JSON. */
  fotos: string;
  tags: string;
  item_id: string | null;
  codigo_ceg: string | null;
  status: string | null;
  pagamento: string | null;
  avulsos: number | null;
}

/** Por que o item fica de fora, ou undefined se a ação vale para ele. */
function impedimento(l: Linha, d: Dados): string | undefined {
  const comClaim = !!l.item_id && l.status !== "DISPONIVEL";
  if (d.acao === "TIRAR" && (!l.item_id || l.avulsos)) return "não está em uma CEG";
  if ((d.acao === "TIRAR" || d.acao === "EXCLUIR") && comClaim) return "tem claim";
  const preco = d.acao === "VALOR" || d.acao === "DESCONTO";
  if (preco && d.cegId && l.pagamento === "PAGO") return "já está pago";
  if (preco && !d.cegId && l.avulsos && comClaim) return "tem claim na vitrine";
  if (d.acao === "TAGS" && juntarTags(JSON.parse(l.tags), d.tags).length > MAX_TAGS) {
    return `passaria de ${MAX_TAGS} tags`;
  }
  return undefined;
}

const DOS_IDS = `(SELECT value FROM json_each(?1))`;

function comandos({ db, user }: Ctx, d: Dados, linhas: Linha[]): D1PreparedStatement[] {
  const ids = JSON.stringify(linhas.map((l) => l.id));
  const agora = agoraIso();
  switch (d.acao) {
    case "TIRAR":
      return [
        // Fora da CEG, o item segue no ponto em que ela estava
        db
          .prepare(
            `UPDATE itens_banco SET etapa = ${etapaAoSair("c.status")} FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
              WHERE i.banco_id = itens_banco.id AND c.status <> 'ABERTA' AND itens_banco.id IN ${DOS_IDS}`,
          )
          .bind(ids),
        db.prepare(`DELETE FROM ceg_items WHERE banco_id IN ${DOS_IDS}`).bind(ids),
      ];
    case "EXCLUIR":
      return [
        db.prepare(`DELETE FROM ceg_items WHERE banco_id IN ${DOS_IDS}`).bind(ids),
        db.prepare(`DELETE FROM itens_banco WHERE id IN ${DOS_IDS}`).bind(ids),
      ];
    case "VALOR":
    case "DESCONTO": {
      const cheio = `COALESCE(valor_cheio_cents, valor_cents)`;
      // O mesmo arredondamento de comDesconto()
      const set =
        d.acao === "VALOR"
          ? `valor_cents = ?2, valor_cheio_cents = NULL`
          : `valor_cents = MAX(1, CAST(ROUND(${cheio} * (100 - ?2) / 100.0) AS INTEGER)),
             valor_cheio_cents = CASE WHEN ?2 > 0 THEN ${cheio} END`;
      const numero = d.acao === "VALOR" ? centavos(d.valor) : d.desconto;
      const naCeg = db
        .prepare(
          `UPDATE ceg_items SET ${set}, atualizado_por_id = ?3, atualizado_em = ?4
            WHERE banco_id IN ${DOS_IDS}
              AND ceg_id IN (SELECT id FROM cegs WHERE avulsos = ${d.cegId ? 0 : 1})`,
        )
        .bind(ids, numero, user.id, agora);
      if (d.cegId) return [naCeg];
      return [
        db
          .prepare(
            `UPDATE itens_banco SET ${set}, atualizado_por_id = ?3, atualizado_em = ?4
              WHERE id IN ${DOS_IDS}`,
          )
          .bind(ids, numero, user.id, agora),
        naCeg,
      ];
    }
    case "CATEGORIA":
      return [
        db
          .prepare(
            `UPDATE itens_banco SET categoria = ?2, atualizado_por_id = ?3, atualizado_em = ?4
              WHERE id IN ${DOS_IDS}`,
          )
          .bind(ids, d.categoria, user.id, agora),
      ];
    case "GRUPO":
      return [
        db
          .prepare(
            `UPDATE itens_banco SET grupo = ?2, atualizado_por_id = ?3, atualizado_em = ?4
              WHERE id IN ${DOS_IDS}`,
          )
          .bind(ids, d.grupo && JSON.stringify(d.grupo), user.id, agora),
      ];
    case "GRUPO_KPOP":
      return [
        db
          .prepare(
            `UPDATE itens_banco SET grupo_kpop = ?2, atualizado_por_id = ?3, atualizado_em = ?4
              WHERE id IN ${DOS_IDS}`,
          )
          .bind(ids, d.grupoKpop, user.id, agora),
      ];
    case "TAGS":
      return [
        db
          .prepare(
            `UPDATE itens_banco SET tags = e.value ->> 'tags', atualizado_por_id = ?2, atualizado_em = ?3
               FROM json_each(?1) e WHERE itens_banco.id = e.value ->> 'id'`,
          )
          .bind(
            JSON.stringify(
              linhas.map((l) => ({
                id: l.id,
                tags: JSON.stringify(juntarTags(JSON.parse(l.tags), d.tags)),
              })),
            ),
            user.id,
            agora,
          ),
      ];
  }
}

const descricao = (d: Dados): string => {
  if (d.acao === "TIRAR") return "tirou da CEG";
  if (d.acao === "EXCLUIR") return "excluiu";
  if (d.acao === "VALOR") return `mudou o valor para ${brl(centavos(d.valor))} em`;
  if (d.acao === "DESCONTO") {
    return d.desconto ? `deu ${d.desconto}% de desconto em` : "tirou o desconto de";
  }
  if (d.acao === "CATEGORIA") return `mudou a categoria para ${d.categoria ?? "nenhuma"} em`;
  if (d.acao === "GRUPO") return d.grupo ? `pôs no ${nomeDoGrupo(d.grupo)}` : "tirou do grupo";
  if (d.acao === "GRUPO_KPOP") {
    return d.grupoKpop ? `mudou o grupo para ${d.grupoKpop} em` : "tirou o grupo de k-pop de";
  }
  return `incluiu as tags ${d.tags.join(", ")} em`;
};

async function emMassa(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const d = await corpo(request, Schema);
  if (d.cegId) await cegDaEquipe(ctx, d.cegId);
  const ids = [...new Set(d.ids)];
  const { results } = await db
    .prepare(
      `SELECT b.id, b.codigo, b.tags,
              (SELECT json_group_array(f.r2_key) FROM item_fotos f WHERE f.banco_id = b.id) AS fotos, i.id AS item_id, i.codigo AS codigo_ceg, i.status,
              i.pagamento, c.avulsos
         FROM itens_banco b LEFT JOIN ceg_items i ON i.banco_id = b.id
         LEFT JOIN cegs c ON c.id = i.ceg_id
        WHERE b.id IN ${DOS_IDS} AND b.comunidade_id = ?2 AND (?3 IS NULL OR i.ceg_id = ?3)
        ORDER BY b.codigo`,
    )
    .bind(JSON.stringify(ids), comunidadeDaSessao(user), d.cegId ?? null)
    .all<Linha>();
  if (results.length !== ids.length) throw naoEncontrado();

  const linhas: Linha[] = [];
  const ignorados: ResultadoEmMassa["ignorados"] = [];
  for (const l of results) {
    const motivo = impedimento(l, d);
    if (motivo) ignorados.push({ codigo: d.cegId ? `#${l.codigo_ceg}` : l.codigo, motivo });
    else linhas.push(l);
  }
  if (linhas.length === 0) {
    throw new ErroHttp(409, `nenhum item pode mudar: ${ignorados[0].motivo}.`);
  }

  // Só estas ações põem item na vitrine ou em SALE
  const avisar = ["TIRAR", "DESCONTO"].includes(d.acao)
    ? await avisoDaVitrine(
        db,
        user,
        linhas.map((l) => l.id),
      )
    : [];
  await transacao(
    db,
    {
      sql: `NOT EXISTS (SELECT 1 FROM json_each(?) e
              LEFT JOIN ceg_items i ON i.banco_id = (e.value ->> 'id')
             WHERE i.id IS NOT (e.value ->> 'item') OR i.status IS NOT (e.value ->> 'status')
                OR i.pagamento IS NOT (e.value ->> 'pagamento'))`,
      binds: [
        JSON.stringify(
          linhas.map((l) => ({
            id: l.id,
            item: l.item_id,
            status: l.status,
            pagamento: l.pagamento,
          })),
        ),
      ],
    },
    "algum item mudou agora há pouco. confira e tente de novo.",
    [
      ...comandos(ctx, d, linhas),
      auditar(
        db,
        user,
        "ITEM",
        `${descricao(d)} ${linhas.length} item(ns): ${linhas.map((l) => l.codigo).join(", ")}`,
        d.cegId ?? linhas[0].id,
      ),
      ...avisar,
    ],
  );
  if (d.acao === "EXCLUIR") {
    await apagarFotos(
      env,
      linhas.flatMap((l) => JSON.parse(l.fotos) as string[]),
    );
  }
  return json({ feitos: linhas.length, ignorados } satisfies ResultadoEmMassa);
}

export const rotasItensEmMassa = [rota("POST", "/api/banco-itens/em-massa", ["GOM"], emMassa)];
