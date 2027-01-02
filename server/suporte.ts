/**
 * Suporte: a conversa de cada conta com a administração da KNODORI. `:conta` é sempre a conta
 * atendida; ela só abre a própria, e qualquer admin abre todas. O que é da comunidade continua com
 * a equipe dela, em mensagens.ts.
 */

import { z } from "zod";
import {
  MAX_MENSAGENS_LEITURA,
  type Conversa,
  type Mensagem,
} from "../src/app/lib/mensagens-types";
import {
  autoria,
  avatarSql,
  notificar,
  notificarAdmins,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { exigirRitmo } from "./auth/limite";
import { comArquivos, servirArquivo } from "./comprovantes";
import { agoraIso, corpo, json, naoEncontrado } from "./http";
import { comUltimaLida, lerEnvio } from "./mensagens";
import { TODAS, desdeDe, rota, type Ctx } from "./rotas";

const LINK = "/suporte";
const linkDaConta = (conta: string) => `${LINK}?com=${encodeURIComponent(conta)}`;

/** Conta da conversa: a administração abre qualquer uma; as outras contas, só a própria. */
function contaDe({ user, params }: Ctx): string {
  const conta = params["conta"];
  if (user.role !== "ADMIN" && conta !== user.id) throw naoEncontrado();
  return conta;
}

/** "responsável em Knodori · joiner em Sakura": o papel da conta em cada comunidade. */
const PAPEIS = `(SELECT group_concat(t, ' · ') FROM (
    SELECT CASE m.papel WHEN 'DONA' THEN 'responsável em ' ELSE 'admin em ' END || c.nome AS t
      FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
     WHERE m.user_id = u.id AND m.status = 'ATIVO' AND u.role = 'GOM'
    UNION ALL
    SELECT 'joiner em ' || c.nome FROM comunidade_joiners j
      JOIN comunidades c ON c.id = j.comunidade_id WHERE j.joiner_id = u.id))`;

/** GET /api/suporte — admin: as conversas que já começaram; as outras contas: só a própria. */
async function conversas({ db, user }: Ctx) {
  const admin = user.role === "ADMIN";
  const { results } = await db
    .prepare(
      `SELECT u.id, u.nome, u.username, ${avatarSql("u")} AS avatar, ${admin ? PAPEIS : "NULL"} AS papeis,
              u.status = 'ATIVO' AND u.excluida_em IS NULL AS ativa,
              m.texto, m.data, m.autor_id = u.id AS da_conta,
              (SELECT COUNT(*) FROM suporte_imagens i WHERE i.mensagem_id = m.id) AS imagens,
              (SELECT COUNT(*) FROM suporte_mensagens n WHERE n.conta_id = u.id
                  AND n.lida_em IS NULL AND n.autor_id ${admin ? "=" : "<>"} u.id) AS nao_lidas
         FROM users u LEFT JOIN suporte_mensagens m ON m.id =
              (SELECT id FROM suporte_mensagens WHERE conta_id = u.id
                ORDER BY data DESC, rowid DESC LIMIT 1)
        WHERE ${admin ? "u.id IN (SELECT conta_id FROM suporte_mensagens)" : "u.id = ?"}
        ORDER BY m.data DESC`,
    )
    .bind(...(admin ? [] : [user.id]))
    .all<{
      id: string;
      nome: string;
      username: string;
      avatar: string | null;
      papeis: string | null;
      ativa: number;
      texto: string | null;
      data: string | null;
      da_conta: number | null;
      imagens: number;
      nao_lidas: number;
    }>();
  return json(
    results.map((r): Conversa => ({
      id: r.id,
      nome: r.nome,
      username: r.username,
      avatarUrl: r.avatar ?? undefined,
      detalhe: r.papeis ?? undefined,
      ativa: !!r.ativa,
      naoLidas: r.nao_lidas,
      ultima: r.data
        ? {
            texto: (r.texto ?? "").slice(0, 200),
            data: r.data,
            minha: !!r.da_conta !== admin,
            imagens: r.imagens,
            sobrePedido: false,
          }
        : undefined,
    })),
  );
}

interface MensagemRow {
  id: string;
  conta_id: string;
  autor_id: string;
  texto: string;
  data: string;
  lida_em: string | null;
  nome: string;
  username: string;
  imagens: string;
}

const MENSAGEM_SQL = `SELECT m.id, m.conta_id, m.autor_id, m.texto, m.data, m.lida_em, u.nome, u.username,
         (SELECT json_group_array(id) FROM (SELECT id FROM suporte_imagens
           WHERE mensagem_id = m.id ORDER BY ordem)) AS imagens
    FROM suporte_mensagens m JOIN users u ON u.id = m.autor_id`;

function lerMensagem(m: MensagemRow, { user }: Ctx): Mensagem {
  const imagens = (JSON.parse(m.imagens) as string[]).map((i) => `/api/suporte/imagens/${i}`);
  const daConta = m.autor_id === m.conta_id;
  const admin = user.role === "ADMIN";
  return {
    id: m.id,
    minha: daConta !== admin,
    texto: m.texto,
    data: m.data,
    imagens: imagens.length ? imagens : undefined,
    lida: !!m.lida_em,
    // Quem respondeu só interessa às outras pessoas da administração
    enviadoPor:
      admin && !daConta && m.autor_id !== user.id
        ? autoria(m.autor_id, m.nome, m.username, m.data)
        : undefined,
  };
}

/** GET /api/suporte/:conta/mensagens — com `?desde=`, como nas diretas. */
async function mensagens(ctx: Ctx) {
  const { db, user } = ctx;
  const conta = contaDe(ctx);
  const desde = desdeDe(ctx);
  const [lista, lida] = await db.batch<MensagemRow>([
    db
      .prepare(
        `${MENSAGEM_SQL} WHERE m.conta_id = ? AND m.data >= ?
          ORDER BY m.data DESC, m.rowid DESC LIMIT ${MAX_MENSAGENS_LEITURA}`,
      )
      .bind(conta, desde),
    ...(desde
      ? [
          db
            .prepare(
              `${MENSAGEM_SQL} WHERE m.id = (SELECT id FROM suporte_mensagens
                 WHERE conta_id = ?1 AND autor_id ${user.role === "ADMIN" ? "<>" : "="} ?1
                   AND lida_em IS NOT NULL ORDER BY data DESC LIMIT 1)`,
            )
            .bind(conta),
        ]
      : []),
  ]);
  return json(comUltimaLida(lista.results, lida?.results).map((m) => lerMensagem(m, ctx)));
}

/** POST /api/suporte/:conta/mensagens (multipart: envioId, texto, até 4 imagens). */
async function enviar(ctx: Ctx) {
  const { db, env, user, request } = ctx;
  const conta = contaDe(ctx);
  await exigirRitmo(db, user.id, "mensagem");
  const { texto, envioId, arquivos, resumo } = await lerEnvio(request);
  const admin = user.role === "ADMIN";
  const id = envioId ? `sup_${envioId}` : novoId("sup");
  const imagens = arquivos.map((arquivo) => {
    const imagemId = novoId("img");
    return { id: imagemId, chave: `suporte/${conta}/${imagemId}`, arquivo };
  });
  // Um aviso por conversa: o novo toma o lugar do que ainda não foi lido
  const avisoAnterior = db
    .prepare(
      `DELETE FROM notifications WHERE type = 'MENSAGEM' AND read_at IS NULL AND link_url = ?1
          AND (?2 IS NULL OR user_id = ?2)`,
    )
    .bind(...(admin ? [LINK, conta] : [linkDaConta(conta), null]));
  const aviso = admin
    ? notificar(db, conta, {
        tipo: "MENSAGEM",
        titulo: "nova mensagem da KNODORI",
        mensagem: resumo,
        link: LINK,
        comunidadeId: null,
      })
    : notificarAdmins(db, {
        tipo: "MENSAGEM",
        titulo: `suporte: mensagem de ${user.username}`,
        mensagem: resumo,
        link: linkDaConta(conta),
      });
  const gravar = () =>
    transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM users WHERE id = ? AND status = 'ATIVO' AND onboarding_ok = 1
                       AND role <> 'ADMIN')`,
        binds: [conta],
      },
      "esta conta não pode receber mensagens.",
      [
        db
          .prepare(
            `INSERT INTO suporte_mensagens (id, conta_id, autor_id, texto, data) VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(id, conta, user.id, texto, agoraIso()),
        ...imagens.map((i, ordem) =>
          db
            .prepare(
              `INSERT INTO suporte_imagens (id, mensagem_id, r2_key, ordem) VALUES (?, ?, ?, ?)`,
            )
            .bind(i.id, id, i.chave, ordem),
        ),
        avisoAnterior,
        aviso,
        db.prepare(`${MENSAGEM_SQL} WHERE m.id = ?`).bind(id),
      ],
    );
  try {
    const r = await comArquivos(env, imagens, gravar);
    return json(lerMensagem(r.at(-1)!.results[0] as MensagemRow, ctx), 201);
  } catch (e) {
    if (!envioId || !violouUnique(e, "suporte_mensagens.id")) throw e;
    // Já chegou na primeira tentativa. Só devolve se for mesmo desta conta, nesta conversa
    const ja = await db
      .prepare(`${MENSAGEM_SQL} WHERE m.id = ? AND m.autor_id = ? AND m.conta_id = ?`)
      .bind(id, user.id, conta)
      .first<MensagemRow>();
    if (!ja) throw naoEncontrado();
    return json(lerMensagem(ja, ctx));
  }
}

const LidasSchema = z.object({ ate: z.string().datetime() });

/** POST /api/suporte/:conta/lidas. A leitura de uma admin vale para a administração inteira. */
async function marcarLidas(ctx: Ctx) {
  const { db, user, request } = ctx;
  const conta = contaDe(ctx);
  const { ate } = await corpo(request, LidasSchema);
  const admin = user.role === "ADMIN";
  const doOutro = `autor_id ${admin ? "=" : "<>"} conta_id`;
  const agora = agoraIso();
  await db.batch([
    db
      .prepare(
        `UPDATE suporte_mensagens SET lida_em = ? WHERE conta_id = ? AND ${doOutro}
            AND lida_em IS NULL AND data <= ?`,
      )
      .bind(agora, conta, ate),
    db
      .prepare(
        `UPDATE notifications SET read_at = ?1 WHERE type = 'MENSAGEM' AND read_at IS NULL
            AND link_url = ?2 AND (?3 IS NULL OR user_id = ?3)
            AND NOT EXISTS (SELECT 1 FROM suporte_mensagens
                             WHERE conta_id = ?4 AND ${doOutro} AND lida_em IS NULL)`,
      )
      .bind(agora, admin ? linkDaConta(conta) : LINK, admin ? null : conta, conta),
  ]);
  return json({ ok: true });
}

/** GET /api/suporte/imagens/:id — a conta da conversa e a administração. */
async function imagem({ db, env, user, params }: Ctx) {
  const r = await db
    .prepare(
      `SELECT i.r2_key, m.conta_id FROM suporte_imagens i
         JOIN suporte_mensagens m ON m.id = i.mensagem_id WHERE i.id = ?`,
    )
    .bind(params["id"])
    .first<{ r2_key: string; conta_id: string }>();
  if (!r || (user.role !== "ADMIN" && r.conta_id !== user.id)) throw naoEncontrado();
  return servirArquivo(env, r.r2_key, { nome: "imagem" });
}

export const rotasSuporte = [
  rota("GET", "/api/suporte", TODAS, conversas),
  rota("GET", "/api/suporte/:conta/mensagens", TODAS, mensagens),
  rota("POST", "/api/suporte/:conta/mensagens", TODAS, enviar),
  rota("POST", "/api/suporte/:conta/lidas", TODAS, marcarLidas),
  rota("GET", "/api/suporte/imagens/:id", TODAS, imagem),
];
