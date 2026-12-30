/**
 * Pagar vários itens de uma vez: o servidor soma, gera o Pix com o valor e calcula o cartão. O
 * dinheiro vai direto para a comunidade; quem confirma é a equipe, item a item, pelo comprovante.
 */

import { z } from "zod";
import {
  MAX_ITENS_POR_PAGAMENTO,
  brl,
  telefoneWhatsApp,
  type PagamentoJunto,
} from "../src/app/lib/financeiro-types";
import { codigoPix, type TipoChavePix } from "../src/app/lib/pix";
import { fixarAtraso } from "./atraso";
import { auditar, notificarEquipe, novoId, transacao } from "./comum";
import { comArquivos, lerArquivos } from "./comprovantes";
import { ErroHttp, corpo, json } from "./http";
import { opcoesNoCartao } from "./pricing-engine";
import { comunidadeAtiva, rota, type Ctx } from "./rotas";

const Itens = z
  .array(z.string().min(1).max(100))
  .min(1, "escolha o que pagar.")
  .max(MAX_ITENS_POR_PAGAMENTO, `escolha até ${MAX_ITENS_POR_PAGAMENTO} itens por vez.`)
  .transform((ids) => [...new Set(ids)]);

const MUDOU = "algum desses itens já foi pago ou está em conferência. confira a lista de novo.";

/** Itens ganhos pela conta (?1) na comunidade aberta (?2), entre os ids (?3), ainda sem pagamento. */
const A_PAGAR = `FROM vw_debitos d
  WHERE d.origem = 'CLAIM' AND d.joiner_id = ?1 AND d.comunidade_id = ?2
    AND d.ref_id IN (SELECT value FROM json_each(?3))
    AND NOT EXISTS (SELECT 1 FROM comprovantes k
                     WHERE k.contexto = 'CEG_ITEM' AND k.ref_id = d.ref_id AND k.joiner_id = ?1)`;

/** O item com a taxa de atraso dele, se houver. */
const SOMADO = `MAX(CASE d.tipo WHEN 'ITEM' THEN d.descricao END)
    || CASE WHEN COUNT(*) > 1 THEN ' (com taxa de atraso)' ELSE '' END AS descricao,
  SUM(d.valor_cents) AS valor_cents`;

/** POST /api/pagamentos — quanto dá, o código Pix e as parcelas. Não grava nada. */
async function calcular({ db, user, request }: Ctx) {
  const { itens: ids } = await corpo(request, z.object({ itens: Itens }));
  const comunidade = comunidadeAtiva(user);
  const [itens, dados] = await db.batch([
    db
      .prepare(`SELECT d.ref_id, ${SOMADO} ${A_PAGAR} GROUP BY d.ref_id ORDER BY 2`)
      .bind(user.id, comunidade, JSON.stringify(ids)),
    db
      .prepare(
        `SELECT nome, pix_tipo, pix_chave, pix_nome, pix_cidade, whatsapp FROM comunidades WHERE id = ?`,
      )
      .bind(comunidade),
  ]);
  const linhas = itens.results as { ref_id: string; descricao: string; valor_cents: number }[];
  if (linhas.length !== ids.length) throw new ErroHttp(409, MUDOU);
  const c = dados.results[0] as {
    nome: string;
    pix_tipo: TipoChavePix | null;
    pix_chave: string | null;
    pix_nome: string | null;
    pix_cidade: string | null;
    whatsapp: string | null;
  };
  const totalCents = linhas.reduce((t, i) => t + i.valor_cents, 0);
  return json({
    comunidade: c.nome,
    totalCents,
    itens: linhas.map((i) => ({
      id: i.ref_id,
      descricao: i.descricao,
      valorCents: i.valor_cents,
    })),
    pix:
      c.pix_chave && c.pix_nome && c.pix_cidade
        ? {
            codigo: codigoPix({
              chave: c.pix_chave,
              nome: c.pix_nome,
              cidade: c.pix_cidade,
              valorCents: totalCents,
            }),
            nome: c.pix_nome,
          }
        : undefined,
    cartao: opcoesNoCartao(totalCents).map(({ parcelas, totalCents, parcelaCents }) => ({
      parcelas,
      totalCents,
      parcelaCents,
    })),
    whatsapp: telefoneWhatsApp(c.whatsapp ?? "") ?? undefined,
  } satisfies PagamentoJunto);
}

/**
 * POST /api/pagamentos/comprovante — um arquivo para todos os itens. Cada item ganha o seu
 * comprovante, então conferir, marcar como pago e exportar funcionam como sempre. A chave no banco
 * é única: as cópias levam "#n" no fim e apontam para o mesmo arquivo (`chaveDoArquivo`).
 */
async function enviarComprovante(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const comunidade = comunidadeAtiva(user);
  const { arquivos, campos } = await lerArquivos(request);
  const arquivo = arquivos[0];
  if (!arquivo) throw new ErroHttp(400, "anexe o comprovante do pagamento.");
  let lidos: unknown;
  try {
    lidos = JSON.parse(campos["itens"] ?? "");
  } catch {
    lidos = [];
  }
  const r = Itens.safeParse(lidos);
  if (!r.success) throw new ErroHttp(400, r.error.issues[0].message);
  const ids = r.data;
  const lista = JSON.stringify(ids);
  const { results } = await db
    .prepare(`SELECT ${SOMADO} ${A_PAGAR} GROUP BY d.ref_id ORDER BY 1`)
    .bind(user.id, comunidade, lista)
    .all<{ descricao: string; valor_cents: number }>();
  if (results.length !== ids.length) throw new ErroHttp(409, MUDOU);
  const total = brl(results.reduce((t, i) => t + i.valor_cents, 0) / 100);
  const quantos = ids.length === 1 ? results[0].descricao : `${ids.length} itens`;
  const chave = `comprovantes/${comunidade}/${novoId("cmp")}`;
  await comArquivos(env, [{ chave, arquivo }], () =>
    transacao(
      db,
      {
        sql: `(SELECT COUNT(DISTINCT d.ref_id) ${A_PAGAR}) = ?4`,
        binds: [user.id, comunidade, lista, ids.length],
      },
      MUDOU,
      [
        fixarAtraso(db, { joinerId: user.id, contexto: "CEG_ITEM", refs: ids, porId: user.id }),
        db
          .prepare(
            `INSERT INTO comprovantes (id, contexto, ref_id, joiner_id, nome, tipo, tamanho, r2_key, por_id)
             SELECT 'cmp_' || lower(hex(randomblob(16))), 'CEG_ITEM', value, ?1, ?2, ?3, ?4,
                    ?5 || '#' || key, ?1 FROM json_each(?6)`,
          )
          .bind(user.id, arquivo.nome, arquivo.tipo, arquivo.bytes.byteLength, chave, lista),
        auditar(
          db,
          user,
          "PAGAMENTO",
          `anexou o comprovante de ${quantos} (${total}): ${results.map((i) => i.descricao).join(", ")}`.slice(
            0,
            1000,
          ),
          ids[0],
          comunidade,
        ),
        notificarEquipe(db, comunidade!, {
          tipo: "COMPROVANTE_ENVIADO",
          titulo: "comprovante para conferir",
          mensagem: `${user.username} enviou o comprovante de ${quantos}: ${total}.`,
          link: "/cegs",
        }),
      ],
    ),
  );
  return json({ ok: true }, 201);
}

export const rotasPagamentos = [
  rota("POST", "/api/pagamentos", ["JOINER"], calcular),
  rota("POST", "/api/pagamentos/comprovante", ["JOINER"], enviarComprovante),
];
