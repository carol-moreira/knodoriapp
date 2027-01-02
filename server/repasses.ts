/** Repasse de um item pago (pedido mercari, item de CEG ou avulso) entre joiners da mesma comunidade. */

import { z } from "zod";
import type { OrigemItem } from "../src/app/lib/envios-types";
import type { JoinerCadastro, SolicitacaoRepasse } from "../src/app/lib/repasse-types";
import { comArquivos, comprovantesPorRef, inserirComprovante, lerArquivos } from "./comprovantes";
import { auditar, autoria, notificar, notificarEquipe, novoId, transacao } from "./comum";
import { itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeAtiva, comunidadeDaSessao, rota, type Ctx } from "./rotas";

/** GOM: os da comunidade. Joiner: os que ela pediu na comunidade ativa. */
async function listar({ db, user }: Ctx) {
  const v =
    user.role === "GOM"
      ? {
          sql: `SELECT r.id FROM repasses r JOIN cegs c ON c.id = r.ceg_id WHERE c.comunidade_id = ?`,
          binds: [comunidadeDaSessao(user)],
        }
      : {
          sql: `SELECT r.id FROM repasses r JOIN cegs c ON c.id = r.ceg_id
                 WHERE r.remetente_id = ? AND c.comunidade_id = ?`,
          binds: [user.id, comunidadeAtiva(user)],
        };
  const [{ results }, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT r.*, c.nome AS ceg_nome, a.nome AS a_nome, a.username AS a_username,
                b.nome AS b_nome, b.username AS b_username, g.nome AS g_nome, g.username AS g_username
           FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users a ON a.id = r.remetente_id
           JOIN users b ON b.id = r.destinatario_id LEFT JOIN users g ON g.id = r.decidido_por_id
          WHERE r.id IN (${v.sql}) ORDER BY r.data_solicitacao DESC LIMIT 500`,
      )
      .bind(...v.binds)
      .all<{
        id: string;
        ceg_id: string;
        ceg_nome: string;
        pedido_id: string | null;
        ceg_item_id: string | null;
        item_descricao: string;
        valor_cents: number;
        remetente_id: string;
        a_nome: string;
        a_username: string;
        destinatario_id: string;
        b_nome: string;
        b_username: string;
        observacao: string | null;
        status: SolicitacaoRepasse["status"];
        data_solicitacao: string;
        motivo: string | null;
        decidido_em: string | null;
        decidido_por_id: string | null;
        g_nome: string | null;
        g_username: string | null;
      }>(),
    comprovantesPorRef(db, "REPASSE", v),
  ]);
  return json(
    results.map((r): SolicitacaoRepasse => ({
      id: r.id,
      cegId: r.ceg_id,
      cegNome: r.ceg_nome,
      refId: r.ceg_item_id ?? r.pedido_id ?? undefined,
      itemDescricao: r.item_descricao,
      valorBrl: r.valor_cents / 100,
      remetente: { id: r.remetente_id, nome: r.a_nome, username: r.a_username },
      destinatario: { id: r.destinatario_id, nome: r.b_nome, username: r.b_username },
      pagamentoConfirmado: true,
      comprovante: comprovantes.get(r.id)?.[0],
      observacao: r.observacao ?? undefined,
      status: r.status,
      dataSolicitacao: r.data_solicitacao,
      motivo: r.motivo ?? undefined,
      decididoEm: r.decidido_em ?? undefined,
      decididoPor: autoria(r.decidido_por_id, r.g_nome, r.g_username, r.decidido_em),
    })),
  );
}

/** Quem pode ter itens na comunidade: joiners e a equipe, mesmo quem dela ainda não comprou. */
export const PARTICIPANTES = `(SELECT comunidade_id, joiner_id FROM comunidade_joiners
  UNION SELECT m.comunidade_id, m.user_id FROM comunidade_membros m JOIN users e ON e.id = m.user_id
         WHERE m.status = 'ATIVO' AND e.role = 'GOM')`;

/** Joiner ativa, com o @ exato, que divide a comunidade ativa com quem procura. */
async function buscarJoiner({ db, user, params }: Ctx) {
  const username = `@${params["username"].trim().replace(/^@+/, "")}`;
  const row = await db
    .prepare(
      `SELECT u.id, u.nome, u.username FROM users u
        WHERE u.username = ?1 COLLATE NOCASE AND u.role <> 'ADMIN' AND u.status = 'ATIVO' AND u.id <> ?2
          AND EXISTS (SELECT 1 FROM ${PARTICIPANTES} a JOIN comunidade_joiners b
                ON b.comunidade_id = a.comunidade_id
               WHERE a.joiner_id = u.id AND b.joiner_id = ?2 AND a.comunidade_id = ?3)`,
    )
    .bind(username, user.id, comunidadeAtiva(user))
    .first<JoinerCadastro>();
  if (!row) throw naoEncontrado();
  return json(row);
}

interface ItemRepassavel {
  comunidade_id: string;
  ceg_id: string | null;
  ceg_nome: string | null;
  valor_cents: number;
  /** Item de CEG ou avulso. */
  descricao: string | null;
  /** Pedido mercari: o que há nele. */
  itens: string | null;
}

/** ?3 = quem vai receber: joiner ativa da comunidade do item. */
const destinoOk = (
  comunidade: string,
) => `EXISTS (SELECT 1 FROM ${PARTICIPANTES} j JOIN users u ON u.id = j.joiner_id
  WHERE j.comunidade_id = ${comunidade} AND j.joiner_id = ?3 AND u.status = 'ATIVO' AND u.role <> 'ADMIN')`;
const foraDeEnvio = (origem: OrigemItem, id: string) =>
  `NOT EXISTS (SELECT 1 FROM envio_itens e WHERE e.origem = '${origem}' AND e.ref_id = ${id})`;

const SEMPRE = () => "1";
/**
 * SQL: `dono` pode repassar o item `id`: pago, com a compra confirmada e fora de um envio. `mais`
 * recebe a comunidade do item e acrescenta uma condição.
 */
export const PODE_REPASSAR: Record<
  OrigemItem,
  (id: string, dono: string, mais?: (comunidade: string) => string) => string
> = {
  MERCARI: (id, dono, mais = SEMPRE) => `EXISTS (SELECT 1 FROM pedidos_mercari p
     WHERE p.id = ${id} AND p.joiner_id = ${dono}
       AND p.ceg_id IS NOT NULL AND p.status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO')
       AND ${foraDeEnvio("MERCARI", "p.id")} AND ${mais("p.comunidade_id")})`,
  CLAIM: (id, dono, mais = SEMPRE) => `EXISTS (SELECT 1 FROM ceg_items i
      JOIN claims k ON k.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
     WHERE i.id = ${id} AND k.joiner_id = ${dono}
       AND i.status = 'CONFIRMADO' AND i.abandonado = 0 AND i.pagamento = 'PAGO'
       AND ${foraDeEnvio("CLAIM", "i.id")} AND ${mais("c.comunidade_id")})`,
};

/** O anúncio deste repasse no joiner shop acompanha o pedido (?1 = item, ?2 = quem repassa). */
const mudarAnuncio = (
  db: D1Database,
  coluna: "pedido_id" | "ceg_item_id",
  refId: string | null,
  donoId: string,
  status: "DISPONIVEL" | "RESERVADO" | "VENDIDO",
) =>
  db
    .prepare(
      `UPDATE anuncio_itens SET status = ?3 WHERE status <> 'VENDIDO'
          AND anuncio_id IN (SELECT id FROM anuncios WHERE ${coluna} = ?1 AND autor_id = ?2)`,
    )
    .bind(refId, donoId, status);

/**
 * O que muda entre um pedido mercari e um item de CEG (ou avulso): onde ler, quando pode ser
 * repassado (?1 = item, ?2 = quem repassa, ?3 = quem recebe) e onde trocar o dono.
 */
const ALVOS: Record<
  OrigemItem,
  { coluna: "pedido_id" | "ceg_item_id"; buscar: string; livre: string; trocarDono: string[] }
> = {
  MERCARI: {
    coluna: "pedido_id",
    buscar: `SELECT p.comunidade_id, p.ceg_id, c.nome AS ceg_nome, p.valor_brl_cents AS valor_cents,
                    NULL AS descricao, ${itensJson("p.id")} AS itens
               FROM pedidos_mercari p LEFT JOIN cegs c ON c.id = p.ceg_id
              WHERE p.id = ? AND p.joiner_id = ?`,
    livre: PODE_REPASSAR.MERCARI("?1", "?2", destinoOk),
    trocarDono: [
      `UPDATE pedidos_mercari SET joiner_id = ?2, atualizado_por_id = ?3, atualizado_em = ?4
        WHERE id = ?1`,
    ],
  },
  CLAIM: {
    coluna: "ceg_item_id",
    buscar: `SELECT c.comunidade_id, c.id AS ceg_id, c.nome AS ceg_nome, i.valor_cents,
                    '#' || i.codigo || ' ' || i.nome AS descricao, NULL AS itens
               FROM ceg_items i JOIN claims k ON k.id = i.claim_id JOIN cegs c ON c.id = i.ceg_id
              WHERE i.id = ? AND k.joiner_id = ? AND i.status = 'CONFIRMADO'`,
    livre: PODE_REPASSAR.CLAIM("?1", "?2", destinoOk),
    // O claim confirmado é quem diz de quem é o item: passa com os dados do perfil novo
    trocarDono: [
      `UPDATE claims SET (joiner_id, joiner_nome, joiner_username, joiner_telefone) =
              (SELECT id, nome, username, telefone FROM users WHERE id = ?2), da_equipe = 0
        WHERE id = (SELECT claim_id FROM ceg_items WHERE id = ?1)`,
      `UPDATE ceg_items SET atualizado_por_id = ?3, atualizado_em = ?4 WHERE id = ?1`,
    ],
  },
};

/** Multipart: origem, refId, destinatarioId, observacao + comprovante do pix em `arquivo`. */
async function solicitar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const { arquivos, campos } = await lerArquivos(request);
  const origem = campos["origem"] as OrigemItem;
  const refId = campos["refId"] ?? "";
  const alvo = Object.hasOwn(ALVOS, origem) ? ALVOS[origem] : undefined;
  if (!alvo) throw naoEncontrado();
  const item = await db.prepare(alvo.buscar).bind(refId, user.id).first<ItemRepassavel>();
  if (!item) throw naoEncontrado();
  if (!item.ceg_id) throw new ErroHttp(409, "só itens pagos e com a compra confirmada.");
  const destinatarioId = campos["destinatarioId"] ?? "";
  if (destinatarioId === user.id) {
    throw new ErroHttp(400, "você não pode repassar para a própria conta.");
  }
  const destinatario = await db
    .prepare(
      `SELECT u.username FROM ${PARTICIPANTES} j JOIN users u ON u.id = j.joiner_id
        WHERE j.comunidade_id = ? AND u.id = ? AND u.role <> 'ADMIN' AND u.status = 'ATIVO'`,
    )
    .bind(item.comunidade_id, destinatarioId)
    .first<{ username: string }>();
  if (!destinatario) throw naoEncontrado();
  if (!arquivos[0]) throw new ErroHttp(400, "anexe o comprovante do pagamento.");
  const observacao = (campos["observacao"] ?? "").trim().slice(0, 500);
  const descricao = item.descricao ?? resumoDosItens(item.itens);
  const id = novoId("rep");
  const cmpId = novoId("cmp");
  const chave = `comprovantes/${item.comunidade_id}/${cmpId}`;
  await comArquivos(env, [{ chave, arquivo: arquivos[0] }], () =>
    transacao(
      db,
      {
        sql: `${alvo.livre} AND NOT EXISTS
                (SELECT 1 FROM repasses WHERE ${alvo.coluna} = ?1 AND status = 'PENDENTE')`,
        binds: [refId, user.id, destinatarioId],
      },
      "este item não pode ser repassado agora: ele precisa estar pago, sem outro repasse em análise e fora de um envio.",
      [
        db
          .prepare(
            `INSERT INTO repasses (id, ceg_id, ${alvo.coluna}, item_descricao, valor_cents,
                                   remetente_id, destinatario_id, observacao, data_solicitacao)
             VALUES (?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            id,
            item.ceg_id,
            refId,
            descricao,
            item.valor_cents,
            user.id,
            destinatarioId,
            observacao || null,
            agoraIso(),
          ),
        mudarAnuncio(db, alvo.coluna, refId, user.id, "RESERVADO"),
        inserirComprovante(ctx, {
          id: cmpId,
          chave,
          contexto: "REPASSE",
          refId: id,
          joinerId: user.id,
          arquivo: arquivos[0],
        }),
        auditar(
          db,
          user,
          "REPASSE",
          `pediu o repasse de ${descricao} (${item.ceg_nome}) para ${destinatario.username}`,
          id,
          item.comunidade_id,
        ),
        notificarEquipe(db, item.comunidade_id, {
          tipo: "REPASSE",
          titulo: "nova solicitação de repasse",
          mensagem: `${user.username} quer repassar ${descricao} (${item.ceg_nome}) para ${destinatario.username}.`,
          link: "/cegs",
        }),
      ],
    ),
  );
  return json({ id }, 201);
}

/** Repasse da comunidade (equipe) ou pedido pela própria conta (joiner), ou 404. */
async function repasseDaSessao({ db, user, params }: Ctx) {
  const equipe = user.role === "GOM";
  const r = await db
    .prepare(
      `SELECT r.id, r.pedido_id, r.ceg_item_id, r.item_descricao, r.remetente_id, r.destinatario_id,
              c.comunidade_id, c.nome AS ceg_nome, a.username AS de, b.username AS para
         FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users a ON a.id = r.remetente_id
         JOIN users b ON b.id = r.destinatario_id
        WHERE r.id = ? AND ${equipe ? "c.comunidade_id" : "r.remetente_id"} = ?`,
    )
    .bind(params["id"], equipe ? comunidadeDaSessao(user) : user.id)
    .first<{
      id: string;
      comunidade_id: string;
      pedido_id: string | null;
      ceg_item_id: string | null;
      item_descricao: string;
      remetente_id: string;
      destinatario_id: string;
      ceg_nome: string;
      de: string;
      para: string;
    }>();
  if (!r) throw naoEncontrado();
  return r;
}

/** O item muda de dono na mesma transação da confirmação. */
async function confirmar(ctx: Ctx) {
  const { db, user } = ctx;
  const r = await repasseDaSessao(ctx);
  const agora = agoraIso();
  const alvo = r.ceg_item_id ? ALVOS.CLAIM : ALVOS.MERCARI;
  const refId = r.ceg_item_id ?? r.pedido_id;
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM repasses WHERE id = ?4 AND status = 'PENDENTE') AND ${alvo.livre}`,
      binds: [refId, r.remetente_id, r.destinatario_id, r.id],
    },
    "este repasse já foi resolvido, ou o item ou a conta de destino mudou de situação.",
    [
      db
        .prepare(
          `UPDATE repasses SET status = 'CONFIRMADO', decidido_em = ?, decidido_por_id = ?
            WHERE id = ?`,
        )
        .bind(agora, user.id, r.id),
      // Admin pode receber antes da primeira compra; quem é responsável não vira joiner
      db
        .prepare(
          `INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id)
           SELECT id, ?2 FROM comunidades WHERE id = ?1 AND gom_id <> ?2`,
        )
        .bind(r.comunidade_id, r.destinatario_id),
      ...alvo.trocarDono.map((sql) => {
        const binds = [refId, r.destinatario_id, user.id, agora];
        return db.prepare(sql).bind(...(sql.includes("?4") ? binds : binds.slice(0, 2)));
      }),
      mudarAnuncio(db, alvo.coluna, refId, r.remetente_id, "VENDIDO"),
      auditar(
        db,
        user,
        "REPASSE",
        `confirmou o repasse de ${r.item_descricao} de ${r.de} para ${r.para}`,
        r.id,
      ),
      notificar(db, r.destinatario_id, {
        comunidadeId: comunidadeDaSessao(user),
        tipo: "REPASSE",
        titulo: "repasse confirmado",
        mensagem: `${r.item_descricao} (${r.ceg_nome}) agora é seu! repassado por ${r.de} e confirmado por ${user.username}.`,
        link: "/compras",
      }),
      notificar(db, r.remetente_id, {
        comunidadeId: comunidadeDaSessao(user),
        tipo: "REPASSE",
        titulo: "repasse confirmado",
        mensagem: `o repasse de ${r.item_descricao} (${r.ceg_nome}) para ${r.para} foi confirmado por ${user.username}.`,
        link: "/compras",
      }),
    ],
  );
  return json({ ok: true });
}

/** Encerra um repasse pendente sem trocar o dono: o item fica livre de novo. */
async function encerrar(
  ctx: Ctx,
  r: Awaited<ReturnType<typeof repasseDaSessao>>,
  status: "RECUSADO" | "CANCELADO",
  motivo: string | null,
  aviso: D1PreparedStatement,
) {
  const { db, user } = ctx;
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM repasses WHERE id = ? AND status = 'PENDENTE')`,
      binds: [r.id],
    },
    "este repasse já foi resolvido.",
    [
      db
        .prepare(
          `UPDATE repasses SET status = ?, motivo = ?, decidido_em = ?, decidido_por_id = ?
            WHERE id = ?`,
        )
        .bind(status, motivo, agoraIso(), user.id, r.id),
      mudarAnuncio(
        db,
        r.ceg_item_id ? "ceg_item_id" : "pedido_id",
        r.ceg_item_id ?? r.pedido_id,
        r.remetente_id,
        "DISPONIVEL",
      ),
      auditar(
        db,
        user,
        "REPASSE",
        `${status === "RECUSADO" ? "recusou" : "cancelou"} o repasse de ${r.item_descricao} de ${r.de} para ${r.para}`,
        r.id,
        r.comunidade_id,
      ),
      aviso,
    ],
  );
  return json({ ok: true });
}

const RecusaSchema = z.object({
  motivo: z.string().trim().min(5, "explique o motivo da recusa.").max(500),
});

async function recusar(ctx: Ctx) {
  const { motivo } = await corpo(ctx.request, RecusaSchema);
  const r = await repasseDaSessao(ctx);
  return encerrar(
    ctx,
    r,
    "RECUSADO",
    motivo,
    notificar(ctx.db, r.remetente_id, {
      comunidadeId: r.comunidade_id,
      tipo: "REPASSE",
      titulo: "repasse recusado",
      mensagem: `o repasse de ${r.item_descricao} (${r.ceg_nome}) para ${r.para} foi recusado por ${ctx.user.username}: ${motivo}. o item continua com você.`,
      link: "/compras",
    }),
  );
}

/** Quem pediu desiste enquanto a equipe não decide. */
async function cancelar(ctx: Ctx) {
  const r = await repasseDaSessao(ctx);
  return encerrar(
    ctx,
    r,
    "CANCELADO",
    null,
    notificarEquipe(ctx.db, r.comunidade_id, {
      tipo: "REPASSE",
      titulo: "repasse cancelado",
      mensagem: `${r.de} cancelou o repasse de ${r.item_descricao} (${r.ceg_nome}) para ${r.para}.`,
      link: "/cegs",
    }),
  );
}

export const rotasRepasses = [
  rota("GET", "/api/repasses", ["GOM", "JOINER"], listar),
  rota("POST", "/api/repasses", ["JOINER"], solicitar),
  rota("POST", "/api/repasses/:id/confirmar", ["GOM"], confirmar),
  rota("POST", "/api/repasses/:id/recusar", ["GOM"], recusar),
  rota("POST", "/api/repasses/:id/cancelar", ["JOINER"], cancelar),
  rota("GET", "/api/joiners/:username", ["JOINER"], buscarJoiner),
];
