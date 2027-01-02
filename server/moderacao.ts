/** Moderação de joiners: a equipe da comunidade pede; o admin da plataforma decide. */

import { z } from "zod";
import {
  MOTIVO_MIN,
  TIPO_MODERACAO_META,
  type SolicitacaoModeracao,
  type StatusModeracao,
  type TipoModeracao,
} from "../src/app/lib/moderacao-types";
import {
  auditar,
  autoria,
  notificar,
  notificarAdmins,
  notificarEquipe,
  novoId,
  transacao,
} from "./comum";
import { tirarDaFila } from "./entrada";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

interface Row {
  id: string;
  tipo: TipoModeracao;
  joiner_id: string;
  joiner_nome: string;
  joiner_username: string;
  comunidade_id: string;
  comunidade_nome: string;
  motivo: string;
  status: StatusModeracao;
  resposta: string | null;
  solicitado_por_id: string;
  sol_nome: string;
  sol_username: string;
  solicitado_em: string;
  decidido_por_id: string | null;
  dec_nome: string | null;
  dec_username: string | null;
  decidido_em: string | null;
}

const SELECT = `SELECT s.*, j.nome AS joiner_nome, j.username AS joiner_username,
    c.nome AS comunidade_nome, a.nome AS sol_nome, a.username AS sol_username,
    d.nome AS dec_nome, d.username AS dec_username
  FROM moderacao_solicitacoes s
  JOIN users j ON j.id = s.joiner_id JOIN comunidades c ON c.id = s.comunidade_id
  JOIN users a ON a.id = s.solicitado_por_id LEFT JOIN users d ON d.id = s.decidido_por_id`;

const deRow = (r: Row): SolicitacaoModeracao => ({
  id: r.id,
  tipo: r.tipo,
  joinerId: r.joiner_id,
  joinerNome: r.joiner_nome,
  joinerUsername: r.joiner_username,
  comunidadeId: r.comunidade_id,
  comunidadeNome: r.comunidade_nome,
  motivo: r.motivo,
  status: r.status,
  solicitadoPor: autoria(r.solicitado_por_id, r.sol_nome, r.sol_username, r.solicitado_em)!,
  decididoPor: autoria(r.decidido_por_id, r.dec_nome, r.dec_username, r.decidido_em),
  resposta: r.resposta ?? undefined,
});

async function listar({ db, user }: Ctx) {
  const consulta =
    user.role === "ADMIN"
      ? db.prepare(`${SELECT} ORDER BY s.solicitado_em DESC LIMIT 200`)
      : db
          .prepare(`${SELECT} WHERE s.comunidade_id = ? ORDER BY s.solicitado_em DESC LIMIT 200`)
          .bind(comunidadeDaSessao(user));
  return json((await consulta.all<Row>()).results.map(deRow));
}

const PedirSchema = z.object({
  tipo: z.enum(["REMOCAO", "BANIMENTO"]),
  joinerId: z.string().min(1).max(100),
  motivo: z
    .string()
    .trim()
    .min(MOTIVO_MIN, `explique o motivo (mínimo de ${MOTIVO_MIN} caracteres).`)
    .max(1000, "motivo longo demais."),
});

async function pedir({ db, user, request }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const { tipo, joinerId, motivo } = await corpo(request, PedirSchema);
  const joiner = await db
    .prepare(
      `SELECT u.username, EXISTS (SELECT 1 FROM comunidade_membros m
                WHERE m.user_id = u.id AND m.comunidade_id = p.comunidade_id) AS da_equipe
         FROM users u JOIN comunidade_joiners p ON p.joiner_id = u.id
        WHERE u.id = ? AND p.comunidade_id = ? AND u.role <> 'ADMIN'`,
    )
    .bind(joinerId, comunidadeId)
    .first<{ username: string; da_equipe: number }>();
  if (!joiner) throw naoEncontrado();
  if (joiner.da_equipe) {
    throw new ErroHttp(409, "esta conta é da equipe. ela precisa sair da equipe primeiro.");
  }

  const { label } = TIPO_MODERACAO_META[tipo];
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO moderacao_solicitacoes
             (id, tipo, joiner_id, comunidade_id, motivo, solicitado_por_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(novoId("mod"), tipo, joinerId, comunidadeId, motivo, user.id),
      auditar(db, user, "MODERACAO", `solicitou ${label} de ${joiner.username}`, joinerId),
      notificarAdmins(db, {
        tipo: "MODERACAO",
        titulo: `pedido de ${label}`,
        mensagem: `${user.username} (${user.comunidadeNome}) pediu ${label} de ${joiner.username}.`,
        link: "/usuarios",
      }),
    ]);
  } catch (e) {
    // Índice moderacao_pendente: uma pendente por joiner e comunidade
    if (e instanceof Error && e.message.includes("UNIQUE")) {
      throw new ErroHttp(409, "já existe uma solicitação em análise para esta conta.");
    }
    throw e;
  }
  return json({ ok: true }, 201);
}

const DecidirSchema = z.object({ resposta: z.string().trim().max(1000).default("") });

const decidir = (decisao: "APROVADA" | "RECUSADA") => async (ctx: Ctx) => {
  const { db, user, request, params } = ctx;
  const { resposta } = await corpo(request, DecidirSchema);
  const row = await db.prepare(`${SELECT} WHERE s.id = ?`).bind(params["id"]).first<Row>();
  if (!row) throw naoEncontrado();

  const { label } = TIPO_MODERACAO_META[row.tipo];
  const aprovada = decisao === "APROVADA";
  const nota = resposta ? ` “${resposta}”` : "";
  // Decisão e efeitos juntos: só uma vale, mesmo com dois admins clicando ao mesmo tempo
  const pendente = {
    sql: `EXISTS (SELECT 1 FROM moderacao_solicitacoes WHERE id = ? AND status = 'PENDENTE')`,
    binds: [row.id],
  };
  await transacao(db, pendente, "esta solicitação já foi decidida.", [
    db
      .prepare(
        `UPDATE moderacao_solicitacoes
            SET status = ?, decidido_por_id = ?, decidido_em = ?, resposta = ? WHERE id = ?`,
      )
      .bind(decisao, user.id, agoraIso(), resposta || null, row.id),
    ...(aprovada
      ? [
          // O banimento suspende a conta na plataforma: ela sai da fila de todas as comunidades
          ...tirarDaFila(db, {
            joinerId: row.joiner_id,
            comunidadeId: row.tipo === "BANIMENTO" ? null : row.comunidade_id,
            porId: user.id,
            texto: `os claims de ${row.joiner_username} na fila foram retirados`,
          }),
          db
            .prepare(`DELETE FROM comunidade_joiners WHERE joiner_id = ? AND comunidade_id = ?`)
            .bind(row.joiner_id, row.comunidade_id),
        ]
      : []),
    ...(aprovada && row.tipo === "BANIMENTO"
      ? [
          db
            .prepare(`UPDATE users SET status = 'SUSPENSO' WHERE id = ? AND role <> 'ADMIN'`)
            .bind(row.joiner_id),
          db.prepare(`DELETE FROM sessoes WHERE user_id = ?`).bind(row.joiner_id),
        ]
      : []),
    ...(aprovada && row.tipo === "REMOCAO"
      ? [
          notificar(db, row.joiner_id, {
            comunidadeId: null,
            tipo: "MODERACAO",
            titulo: `você saiu da comunidade ${row.comunidade_nome}`,
            mensagem:
              "sua participação foi removida, a pedido da comunidade e com a aprovação da KNODORI. as CEGs dessa comunidade não aparecem mais pra você.",
            link: "/inicio",
          }),
        ]
      : []),
    notificarEquipe(db, row.comunidade_id, {
      tipo: "MODERACAO",
      titulo: `${label} ${decisao.toLowerCase()}`,
      mensagem: `a administração ${aprovada ? "aprovou" : "recusou"} a ${label} de ${row.joiner_username}.${nota}`,
      link: "/membros",
    }),
    auditar(
      db,
      user,
      "MODERACAO",
      `${aprovada ? "aprovou" : "recusou"} ${label} de ${row.joiner_username} (${row.comunidade_nome})`,
      row.joiner_id,
      row.comunidade_id,
    ),
  ]);
  return json({ ok: true });
};

export const rotasModeracao = [
  rota("GET", "/api/moderacao", ["ADMIN", "GOM"], listar),
  rota("POST", "/api/moderacao", ["GOM"], pedir),
  rota("POST", "/api/moderacao/:id/aprovar", ["ADMIN"], decidir("APROVADA")),
  rota("POST", "/api/moderacao/:id/recusar", ["ADMIN"], decidir("RECUSADA")),
];
