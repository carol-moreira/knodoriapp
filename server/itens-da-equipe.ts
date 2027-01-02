/**
 * A equipe atrela a si mesma um item livre, sem dar claim: ele fica confirmado na hora. O de quem é
 * responsável já nasce pago, porque seria um pagamento para si mesma; o de admin segue o caminho
 * normal, com pagamento e envio. É como escrever o próprio nome na planilha: joiners veem que o item
 * não está disponível, mas não de quem é (`da_equipe` na mensagem e no claim).
 */

import { avisoDaVitrine } from "./avisos-vitrine";
import { abrirAvulso, cegDeAvulsos, soltarAvulsos } from "./avulsos";
import { auditar, novoId, transacao } from "./comum";
import { ErroHttp, agoraIso, json, naoEncontrado } from "./http";
import { mensagemSistema } from "./itens";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

interface Alvo {
  codigo: string;
  nome: string;
  cegId: string;
  /** Condição SQL do item `i` (?1 = ref). */
  coluna: "id" | "banco_id";
  ref: string;
  livre: string;
  abrir: D1PreparedStatement[];
}

const OCUPADO = "este item já tem claim ou é de outra pessoa.";

async function atrelar({ db, user }: Ctx, a: Alvo) {
  const agora = agoraIso();
  const dona = user.papel === "DONA";
  const claimId = novoId("clm");
  const mensagemId = novoId("cmsg");
  const rotulo = `${a.codigo} (${a.nome})`;
  await transacao(db, { sql: a.livre, binds: [a.ref] }, OCUPADO, [
    ...a.abrir,
    // Admin paga e pede envio como joiner; quem é responsável, não
    ...(dona
      ? []
      : [
          db
            .prepare(
              `INSERT OR IGNORE INTO comunidade_joiners (comunidade_id, joiner_id) VALUES (?, ?)`,
            )
            .bind(comunidadeDaSessao(user), user.id),
        ]),
    db
      .prepare(
        `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo,
                                      da_equipe)
         VALUES (?, ?, ?, ?, ?, ?, 'CLAIM', 1)`,
      )
      .bind(mensagemId, a.cegId, user.id, user.username, `#${rotulo} fica comigo`, agora),
    db
      .prepare(
        `INSERT INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome, joiner_username,
                             joiner_telefone, criado_em, seq, status, decidido_em, decidido_por_id,
                             da_equipe)
         SELECT ?2, i.ceg_id, i.id, ?3, ?4, ?5, ?6, ?7, ?8,
                (SELECT COALESCE(MAX(seq), 0) + 1 FROM claims WHERE ceg_id = i.ceg_id),
                'CONFIRMADO', ?8, ?4, 1
           FROM ceg_items i WHERE i.${a.coluna} = ?1`,
      )
      .bind(
        a.ref,
        claimId,
        mensagemId,
        user.id,
        user.nome,
        user.username,
        user.telefone ?? null,
        agora,
      ),
    db
      .prepare(
        `UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = ?2, pagamento = ?3,
                atualizado_por_id = ?4, atualizado_em = ?5 WHERE ${a.coluna} = ?1`,
      )
      .bind(a.ref, claimId, dona ? "PAGO" : "PENDENTE", user.id, agora),
    auditar(db, user, "CLAIM", `atrelou a si o item ${rotulo}`, claimId),
  ]);
  return json({ ok: true }, 201);
}

/** POST /api/itens/:id/para-mim — item disponível de uma CEG. */
async function daCeg(ctx: Ctx) {
  const { db, user, params } = ctx;
  const i = await db
    .prepare(
      `SELECT i.id, i.codigo, i.nome, i.ceg_id FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
        WHERE i.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{ id: string; codigo: string; nome: string; ceg_id: string }>();
  if (!i) throw naoEncontrado();
  return atrelar(ctx, {
    ...i,
    cegId: i.ceg_id,
    coluna: "id",
    ref: i.id,
    livre: `EXISTS (SELECT 1 FROM ceg_items WHERE id = ? AND status = 'DISPONIVEL')`,
    abrir: [],
  });
}

/** POST /api/banco-itens/:id/para-mim — item livre do banco, na vitrine ou não. */
async function doBanco(ctx: Ctx) {
  const { db, user, params } = ctx;
  const comunidadeId = comunidadeDaSessao(user);
  const b = await db
    .prepare(
      `SELECT id, codigo, nome, valor_cents FROM itens_banco WHERE id = ? AND comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeId)
    .first<{ id: string; codigo: string; nome: string; valor_cents: number }>();
  if (!b) throw naoEncontrado();
  if (b.valor_cents <= 0) throw new ErroHttp(409, "defina o valor do item antes.");
  return atrelar(ctx, {
    ...b,
    cegId: cegDeAvulsos(comunidadeId),
    coluna: "banco_id",
    ref: b.id,
    livre: `NOT EXISTS (SELECT 1 FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
              WHERE i.banco_id = ? AND NOT (c.avulsos = 1 AND i.status = 'DISPONIVEL'))`,
    // O valor e o nome vêm do banco como estão agora
    abrir: [soltarAvulsos(db, [b.id]), ...abrirAvulso(db, comunidadeId, b.id, false)],
  });
}

/** DELETE /api/itens/:id/para-mim — devolve o item; ele volta a ficar livre. */
async function devolver({ db, user, params }: Ctx) {
  const i = await db
    .prepare(
      `SELECT i.id, i.codigo, i.nome, i.ceg_id, i.claim_id, i.banco_id FROM ceg_items i
         JOIN cegs c ON c.id = i.ceg_id JOIN claims k ON k.id = i.claim_id
        WHERE i.id = ? AND c.comunidade_id = ? AND k.joiner_id = ? AND i.status = 'CONFIRMADO'`,
    )
    .bind(params["id"], comunidadeDaSessao(user), user.id)
    .first<{
      id: string;
      codigo: string;
      nome: string;
      ceg_id: string;
      claim_id: string;
      banco_id: string | null;
    }>();
  if (!i) throw naoEncontrado();
  // O avulso de quem é responsável já nasce pago, fora da vitrine: devolvido, ele aparece de novo
  const avisar = await avisoDaVitrine(db, user, i.banco_id ? [i.banco_id] : []);
  const agora = agoraIso();
  const rotulo = `${i.codigo} (${i.nome})`;
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM ceg_items WHERE id = ?1 AND claim_id = ?2 AND status = 'CONFIRMADO'
                      ${user.papel === "DONA" ? "" : "AND pagamento = 'PENDENTE'"})
            AND NOT EXISTS (SELECT 1 FROM comprovantes WHERE contexto = 'CEG_ITEM' AND ref_id = ?1
                              AND joiner_id = ?3)
            AND NOT EXISTS (SELECT 1 FROM envio_itens WHERE origem = 'CLAIM' AND ref_id = ?1)
            AND NOT EXISTS (SELECT 1 FROM repasses WHERE ceg_item_id = ?1 AND status = 'PENDENTE')`,
      binds: [i.id, i.claim_id, user.id],
    },
    "este item já foi pago ou está em um envio ou repasse, então não dá para devolver.",
    [
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', motivo = 'devolvido pela equipe', decidido_em = ?,
                  decidido_por_id = ? WHERE id = ?`,
        )
        .bind(agora, user.id, i.claim_id),
      db
        .prepare(
          `UPDATE ceg_items SET status = 'DISPONIVEL', claim_id = NULL, pagamento = NULL,
                  abandonado = 0, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(user.id, agora, i.id),
      mensagemSistema(db, i.ceg_id, `o ${rotulo} está disponível.`),
      auditar(db, user, "CLAIM", `devolveu o item ${rotulo}, que era seu`, i.claim_id),
      ...avisar,
    ],
  );
  return json({ ok: true });
}

export const rotasItensDaEquipe = [
  rota("POST", "/api/itens/:id/para-mim", ["GOM"], daCeg),
  rota("DELETE", "/api/itens/:id/para-mim", ["GOM"], devolver),
  rota("POST", "/api/banco-itens/:id/para-mim", ["GOM"], doBanco),
];
