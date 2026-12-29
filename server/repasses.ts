/** Repasse de um pedido pago entre duas joiners da mesma comunidade, confirmado pela GOM. */

import type { JoinerCadastro, SolicitacaoRepasse } from "../src/app/lib/repasse-types";
import { comArquivos, comprovantesPorRef, inserirComprovante, lerArquivos } from "./comprovantes";
import { auditar, autoria, notificar, notificarEquipe, novoId, transacao } from "./comum";
import { itensJson, resumoDosItens } from "./comunidade";
import { ErroHttp, agoraIso, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

/** GOM: os da comunidade. Joiner: os que ela pediu. */
async function listar({ db, user }: Ctx) {
  const v =
    user.role === "GOM"
      ? {
          sql: `SELECT r.id FROM repasses r JOIN cegs c ON c.id = r.ceg_id WHERE c.comunidade_id = ?`,
          binds: [comunidadeDaSessao(user)],
        }
      : { sql: `SELECT id FROM repasses WHERE remetente_id = ?`, binds: [user.id] };
  const [{ results }, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT r.*, c.nome AS ceg_nome, a.nome AS a_nome, a.username AS a_username,
                b.nome AS b_nome, b.username AS b_username, g.nome AS g_nome, g.username AS g_username
           FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users a ON a.id = r.remetente_id
           JOIN users b ON b.id = r.destinatario_id LEFT JOIN users g ON g.id = r.confirmado_por_id
          WHERE r.id IN (${v.sql}) ORDER BY r.data_solicitacao DESC LIMIT 500`,
      )
      .bind(...v.binds)
      .all<{
        id: string;
        ceg_id: string;
        ceg_nome: string;
        pedido_id: string | null;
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
        data_confirmacao: string | null;
        confirmado_por_id: string | null;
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
      pedidoId: r.pedido_id ?? undefined,
      itemDescricao: r.item_descricao,
      valorBrl: r.valor_cents / 100,
      remetente: { id: r.remetente_id, nome: r.a_nome, username: r.a_username },
      destinatario: { id: r.destinatario_id, nome: r.b_nome, username: r.b_username },
      pagamentoConfirmado: true,
      comprovante: comprovantes.get(r.id)?.[0],
      observacao: r.observacao ?? undefined,
      status: r.status,
      dataSolicitacao: r.data_solicitacao,
      dataConfirmacao: r.data_confirmacao ?? undefined,
      confirmadoPor: autoria(r.confirmado_por_id, r.g_nome, r.g_username, r.data_confirmacao),
    })),
  );
}

/** Joiner ativa, com o @ exato, que divide uma comunidade com quem procura. */
async function buscarJoiner({ db, user, params }: Ctx) {
  const username = `@${params["username"].trim().replace(/^@+/, "")}`;
  const row = await db
    .prepare(
      `SELECT u.id, u.nome, u.username FROM users u
        WHERE u.username = ?1 COLLATE NOCASE AND u.role = 'JOINER' AND u.status = 'ATIVO' AND u.id <> ?2
          AND EXISTS (SELECT 1 FROM comunidade_joiners a JOIN comunidade_joiners b
                ON b.comunidade_id = a.comunidade_id WHERE a.joiner_id = u.id AND b.joiner_id = ?2)`,
    )
    .bind(username, user.id)
    .first<JoinerCadastro>();
  if (!row) throw naoEncontrado();
  return json(row);
}

/** Etapas em que o item já está pago e em uma caixa. */
const PAGO_NA_CAIXA = `p.ceg_id IS NOT NULL AND p.status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO')`;
const FORA_DE_ENVIO = `NOT EXISTS (SELECT 1 FROM envio_itens e WHERE e.origem = 'MERCARI' AND e.ref_id = p.id)`;
const DESTINATARIA_OK = `EXISTS (SELECT 1 FROM comunidade_joiners j JOIN users u ON u.id = j.joiner_id
  WHERE j.comunidade_id = p.comunidade_id AND j.joiner_id = ?3 AND u.status = 'ATIVO' AND u.role = 'JOINER')`;

/** Multipart: pedidoId, destinatarioId, observacao + comprovante do pix em `arquivo`. */
async function solicitar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const { arquivos, campos } = await lerArquivos(request);
  const pedido = await db
    .prepare(
      `SELECT p.id, p.comunidade_id, p.ceg_id, p.valor_brl_cents, c.nome AS ceg_nome,
              ${itensJson("p.id")} AS itens
         FROM pedidos_mercari p LEFT JOIN cegs c ON c.id = p.ceg_id
        WHERE p.id = ? AND p.joiner_id = ?`,
    )
    .bind(campos["pedidoId"] ?? "", user.id)
    .first<{
      id: string;
      comunidade_id: string;
      ceg_id: string | null;
      valor_brl_cents: number;
      ceg_nome: string;
      itens: string | null;
    }>();
  if (!pedido) throw naoEncontrado();
  if (!pedido.ceg_id) throw new ErroHttp(409, "só itens pagos e com a compra confirmada.");
  const destinatarioId = campos["destinatarioId"] ?? "";
  if (destinatarioId === user.id) throw new ErroHttp(400, "você não pode repassar para si mesma.");
  const destinatario = await db
    .prepare(
      `SELECT u.username FROM comunidade_joiners j JOIN users u ON u.id = j.joiner_id
        WHERE j.comunidade_id = ? AND u.id = ? AND u.role = 'JOINER' AND u.status = 'ATIVO'`,
    )
    .bind(pedido.comunidade_id, destinatarioId)
    .first<{ username: string }>();
  if (!destinatario) throw naoEncontrado();
  if (!arquivos[0]) throw new ErroHttp(400, "anexe o comprovante do pagamento.");
  const observacao = (campos["observacao"] ?? "").trim().slice(0, 500);
  const descricao = resumoDosItens(pedido.itens);
  const id = novoId("rep");
  const cmpId = novoId("cmp");
  const chave = `comprovantes/${pedido.comunidade_id}/${cmpId}`;
  await comArquivos(env, [{ chave, arquivo: arquivos[0] }], () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM pedidos_mercari p WHERE p.id = ?1 AND p.joiner_id = ?2
                AND ${PAGO_NA_CAIXA} AND ${FORA_DE_ENVIO} AND ${DESTINATARIA_OK})
              AND NOT EXISTS (SELECT 1 FROM repasses WHERE pedido_id = ?1 AND status = 'PENDENTE')`,
        binds: [pedido.id, user.id, destinatarioId],
      },
      "este item não pode ser repassado agora: ele precisa estar pago, sem outro repasse em análise e fora de um envio.",
      [
        db
          .prepare(
            `INSERT INTO repasses (id, ceg_id, pedido_id, item_descricao, valor_cents, remetente_id,
                                   destinatario_id, observacao, data_solicitacao)
             VALUES (?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            id,
            pedido.ceg_id,
            pedido.id,
            descricao,
            pedido.valor_brl_cents,
            user.id,
            destinatarioId,
            observacao || null,
            agoraIso(),
          ),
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
          `pediu o repasse de ${descricao} (${pedido.ceg_nome}) para ${destinatario.username}`,
          id,
          pedido.comunidade_id,
        ),
        notificarEquipe(db, pedido.comunidade_id, {
          tipo: "REPASSE",
          titulo: "nova solicitação de repasse",
          mensagem: `${user.username} quer repassar ${descricao} (${pedido.ceg_nome}) para ${destinatario.username}.`,
          link: "/cegs",
        }),
      ],
    ),
  );
  return json({ id }, 201);
}

/** O pedido passa a ser da destinatária, na mesma transação da confirmação. */
async function confirmar(ctx: Ctx) {
  const { db, user, params } = ctx;
  const r = await db
    .prepare(
      `SELECT r.id, r.pedido_id, r.item_descricao, r.remetente_id, r.destinatario_id,
              c.nome AS ceg_nome, a.username AS de, b.username AS para
         FROM repasses r JOIN cegs c ON c.id = r.ceg_id JOIN users a ON a.id = r.remetente_id
         JOIN users b ON b.id = r.destinatario_id
        WHERE r.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{
      id: string;
      pedido_id: string | null;
      item_descricao: string;
      remetente_id: string;
      destinatario_id: string;
      ceg_nome: string;
      de: string;
      para: string;
    }>();
  if (!r) throw naoEncontrado();
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM repasses WHERE id = ?4 AND status = 'PENDENTE')
            AND EXISTS (SELECT 1 FROM pedidos_mercari p WHERE p.id = ?1 AND p.joiner_id = ?2
                  AND ${PAGO_NA_CAIXA} AND ${FORA_DE_ENVIO} AND ${DESTINATARIA_OK})`,
      binds: [r.pedido_id, r.remetente_id, r.destinatario_id, r.id],
    },
    "este repasse já foi confirmado, ou o item ou a conta de destino mudou de situação.",
    [
      db
        .prepare(
          `UPDATE repasses SET status = 'CONFIRMADO', data_confirmacao = ?, confirmado_por_id = ?
            WHERE id = ?`,
        )
        .bind(agora, user.id, r.id),
      db
        .prepare(
          `UPDATE pedidos_mercari SET joiner_id = ?, atualizado_por_id = ?, atualizado_em = ?
            WHERE id = ?`,
        )
        .bind(r.destinatario_id, user.id, agora, r.pedido_id),
      auditar(
        db,
        user,
        "REPASSE",
        `confirmou o repasse de ${r.item_descricao} de ${r.de} para ${r.para}`,
        r.id,
      ),
      notificar(db, r.destinatario_id, {
        tipo: "REPASSE",
        titulo: "repasse confirmado",
        mensagem: `${r.item_descricao} da CEG ${r.ceg_nome} agora é seu! repassado por ${r.de} e confirmado por ${user.username}.`,
        link: "/compras",
      }),
      notificar(db, r.remetente_id, {
        tipo: "REPASSE",
        titulo: "repasse confirmado",
        mensagem: `o repasse de ${r.item_descricao} (${r.ceg_nome}) para ${r.para} foi confirmado por ${user.username}.`,
        link: "/compras",
      }),
    ],
  );
  return json({ ok: true });
}

export const rotasRepasses = [
  rota("GET", "/api/repasses", ["GOM", "JOINER"], listar),
  rota("POST", "/api/repasses", ["JOINER"], solicitar),
  rota("POST", "/api/repasses/:id/confirmar", ["GOM"], confirmar),
  rota("GET", "/api/joiners/:username", ["JOINER"], buscarJoiner),
];
