/** Rodadas de claims: itens, agenda, fila, chat e decisões. A ordem da fila é a do banco. */

import { z } from "zod";
import type { AuthUser } from "../src/app/lib/auth";
import {
  itensCitados,
  type CegItem,
  type CegSchedule,
  type Claim,
  type ClaimMensagem,
} from "../src/app/lib/claims-types";
import { A_VENDA, abrirAvulso, cegDeAvulsos } from "./avulsos";
import { cegsVisiveis } from "./cegs";
import { comprovantesPorRef } from "./comprovantes";
import { auditar, autoria, notificar, notificarEquipe, novoId, transacao } from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagemSistema } from "./itens";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;

type Linha = Record<string, string | number | null>;
const txt = (v: Linha[string]) => (v === null ? undefined : String(v));

/** Tudo das rodadas visíveis, menos o chat. Joiner não recebe contato nem pagamento de outras. */
async function rodadas({ db, user }: Ctx) {
  await abrirRodadas(db);
  const v = cegsVisiveis(user);
  const minha = user.role === "JOINER" ? user.id : null;
  const [itens, agendas, claims, comprovantes] = await Promise.all([
    db
      .prepare(
        `SELECT i.*, cl.joiner_id, u.nome AS u_nome, u.username AS u_username FROM ceg_items i
           LEFT JOIN claims cl ON cl.id = i.claim_id LEFT JOIN users u ON u.id = i.atualizado_por_id
          WHERE i.ceg_id IN (${v.sql})`,
      )
      .bind(...v.binds)
      .all<Linha>(),
    db
      .prepare(
        `SELECT s.*, u.nome AS u_nome, u.username AS u_username FROM ceg_schedules s
           LEFT JOIN users u ON u.id = s.por_id WHERE s.ceg_id IN (${v.sql})`,
      )
      .bind(...v.binds)
      .all<Linha>(),
    db
      .prepare(
        `SELECT c.*, u.nome AS u_nome, u.username AS u_username FROM claims c
           LEFT JOIN users u ON u.id = c.decidido_por_id WHERE c.ceg_id IN (${v.sql})`,
      )
      .bind(...v.binds)
      .all<Linha>(),
    comprovantesPorRef(
      db,
      "CEG_ITEM",
      { sql: `SELECT id FROM ceg_items WHERE ceg_id IN (${v.sql})`, binds: v.binds },
      minha ?? undefined,
    ),
  ]);
  return json({
    agora: agoraIso(),
    itens: itens.results.map((r): CegItem => {
      const id = String(r["id"]);
      // Detalhes do item (pagamento, avaria, comprovante) só para a equipe e a dona do claim
      const meu = !minha || r["joiner_id"] === minha;
      return {
        id,
        cegId: String(r["ceg_id"]),
        codigo: String(r["codigo"]),
        nome: String(r["nome"]),
        valor: Number(r["valor_cents"]) / 100,
        status: r["status"] as CegItem["status"],
        claimId: txt(r["claim_id"]),
        ...(minha
          ? {}
          : {
              bancoId: txt(r["banco_id"]),
              atualizadoPor: autoria(
                r["atualizado_por_id"] as string | null,
                r["u_nome"] as string | null,
                r["u_username"] as string | null,
                r["atualizado_em"] as string | null,
              ),
            }),
        ...(meu
          ? {
              pagamento: txt(r["pagamento"]) as CegItem["pagamento"],
              avaria: !!r["avaria"],
              avariaNota: txt(r["avaria_nota"]),
              abandonado: !!r["abandonado"],
              comprovantes: comprovantes.get(id),
            }
          : {}),
      };
    }),
    agendas: agendas.results.map((r): CegSchedule => ({
      cegId: String(r["ceg_id"]),
      abreEm: String(r["abre_em"]),
      fechaEm: txt(r["fecha_em"]),
      avisoMinutos: Number(r["aviso_minutos"]),
      por: autoria(
        r["por_id"] as string | null,
        r["u_nome"] as string | null,
        r["u_username"] as string | null,
        r["atualizado_em"] as string | null,
      ),
    })),
    claims: claims.results.map((r): Claim => {
      const meu = !minha || r["joiner_id"] === minha;
      return {
        id: String(r["id"]),
        cegId: String(r["ceg_id"]),
        itemId: String(r["item_id"]),
        mensagemId: String(r["mensagem_id"]),
        joinerId: String(r["joiner_id"]),
        joinerNome: String(r["joiner_nome"]),
        joinerUsername: String(r["joiner_username"]),
        criadoEm: String(r["criado_em"]),
        seq: Number(r["seq"]),
        status: r["status"] as Claim["status"],
        decididoEm: txt(r["decidido_em"]),
        ...(meu
          ? {
              joinerTelefone: txt(r["joiner_telefone"]),
              motivo: txt(r["motivo"]),
              decididoPor: autoria(
                r["decidido_por_id"] as string | null,
                r["u_nome"] as string | null,
                r["u_username"] as string | null,
                r["decidido_em"] as string | null,
              ),
            }
          : {}),
      };
    }),
  });
}

// ── Chat ────────────────────────────────────────────────────────────────────

interface Sala {
  id: string;
  nome: string;
  comunidade_id: string;
  status: string;
  avulsos: number;
  abre_em: string | null;
  fecha_em: string | null;
}

/** Sala da CEG: equipe da comunidade ou joiner que participa dela; senão, 404. */
async function sala(db: D1Database, user: AuthUser, cegId: string): Promise<Sala> {
  const row = await db
    .prepare(
      `SELECT c.id, c.nome, c.comunidade_id, c.status, c.avulsos, s.abre_em, s.fecha_em FROM cegs c
         LEFT JOIN ceg_schedules s ON s.ceg_id = c.id
        WHERE c.id = ? AND c.tipo = 'CEG' AND ${
          user.role === "GOM"
            ? "c.comunidade_id = ?"
            : "c.comunidade_id IN (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)"
        }`,
    )
    .bind(cegId, user.role === "GOM" ? comunidadeDaSessao(user) : user.id)
    .first<Sala>();
  if (!row) throw naoEncontrado();
  return row;
}

type Estado = "SEM_AGENDA" | "AGENDADA" | "ABERTA" | "ENCERRADA";
function estadoDa(s: Sala, agora = agoraIso()): Estado {
  // Os avulsos não têm rodada: aceitam claim a qualquer hora
  if (s.avulsos) return "ABERTA";
  if (!s.abre_em) return "SEM_AGENDA";
  if (s.status !== "ABERTA" || (s.fecha_em && agora >= s.fecha_em)) return "ENCERRADA";
  return agora >= s.abre_em ? "ABERTA" : "AGENDADA";
}

async function mensagens({ db, user, params }: Ctx) {
  const s = await sala(db, user, params["id"]);
  await abrirRodadas(db);
  const [msgs, claims] = await Promise.all([
    db
      .prepare(
        `SELECT m.id, m.autor_id, COALESCE(u.username, m.autor_username) AS username, m.texto,
                m.data, m.tipo FROM claim_mensagens m LEFT JOIN users u ON u.id = m.autor_id
          WHERE m.ceg_id = ? ORDER BY m.data DESC LIMIT 300`,
      )
      .bind(s.id)
      .all<{
        id: string;
        autor_id: string;
        username: string;
        texto: string;
        data: string;
        tipo: ClaimMensagem["tipo"];
      }>(),
    db
      .prepare(`SELECT id, mensagem_id FROM claims WHERE ceg_id = ? ORDER BY seq`)
      .bind(s.id)
      .all<{ id: string; mensagem_id: string }>(),
  ]);
  const porMensagem = new Map<string, string[]>();
  for (const c of claims.results) {
    porMensagem.set(c.mensagem_id, [...(porMensagem.get(c.mensagem_id) ?? []), c.id]);
  }
  return json(
    msgs.results.reverse().map((m): ClaimMensagem => ({
      id: m.id,
      cegId: s.id,
      autorId: m.autor_id,
      autorUsername: m.username,
      texto: m.texto,
      data: m.data,
      tipo: m.tipo,
      claimIds: porMensagem.get(m.id),
    })),
  );
}

interface ItemCitado {
  /** Id do item da CEG ou, nos avulsos, do banco. */
  id: string;
  codigo: string;
  nome: string;
}

/**
 * Grava a mensagem e, para cada item, o claim — uma transação só. Quem chega primeiro ao banco
 * fica na frente: horário e `seq` são dele. Item confirmado, rodada fechada ou claim repetido
 * não geram claim, mesmo que mudem no meio do caminho.
 */
async function publicar({ db, user }: Ctx, s: Sala, texto: string, itens: ItemCitado[]) {
  const mensagemId = novoId("cmsg");
  // Nos avulsos o item vem do banco e entra na CEG interna agora, na mesma transação
  const abrir = s.avulsos ? itens.flatMap((i) => abrirAvulso(db, s.comunidade_id, i.id)) : [];
  const agoraSql = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
  await db.batch([
    ...abrir,
    db
      .prepare(
        `INSERT INTO claim_mensagens (id, ceg_id, autor_id, autor_username, texto, data, tipo)
         VALUES (?, ?, ?, ?, ?, ${agoraSql}, 'TEXTO')`,
      )
      .bind(mensagemId, s.id, user.id, user.username, texto),
    ...itens.flatMap((i) => [
      db
        .prepare(
          `INSERT INTO claims (id, ceg_id, item_id, mensagem_id, joiner_id, joiner_nome,
                               joiner_username, joiner_telefone, criado_em, seq)
           SELECT ?1, i.ceg_id, i.id, ?2, ?3, ?4, ?5, ?6, ${agoraSql},
                  (SELECT COALESCE(MAX(seq), 0) + 1 FROM claims WHERE ceg_id = i.ceg_id)
             FROM ceg_items i JOIN cegs c ON c.id = i.ceg_id
             LEFT JOIN ceg_schedules s ON s.ceg_id = c.id
            WHERE (i.id = ?7 OR i.banco_id = ?7) AND i.ceg_id = ?8 AND i.status <> 'CONFIRMADO'
              AND (c.avulsos = 1 OR (c.status = 'ABERTA' AND s.abre_em <= ${agoraSql}
                   AND (s.fecha_em IS NULL OR s.fecha_em > ${agoraSql})))
              AND NOT EXISTS (SELECT 1 FROM claims x WHERE x.item_id = i.id AND x.joiner_id = ?3
                                AND x.status <> 'REJEITADO')`,
        )
        .bind(
          novoId("clm"),
          mensagemId,
          user.id,
          user.nome,
          user.username,
          user.telefone ?? null,
          i.id,
          s.id,
        ),
      db
        .prepare(
          `UPDATE ceg_items SET status = 'RESERVADO' WHERE (id = ?1 OR banco_id = ?1) AND status = 'DISPONIVEL'
             AND EXISTS (SELECT 1 FROM claims WHERE item_id = ceg_items.id AND status = 'PENDENTE')`,
        )
        .bind(i.id),
    ]),
    db
      .prepare(
        `UPDATE claim_mensagens SET tipo = 'CLAIM'
          WHERE id = ?1 AND EXISTS (SELECT 1 FROM claims WHERE mensagem_id = ?1)`,
      )
      .bind(mensagemId),
  ]);

  const { results: criados } = await db
    .prepare(
      `SELECT k.item_id, i.banco_id FROM claims k JOIN ceg_items i ON i.id = k.item_id
        WHERE k.mensagem_id = ?`,
    )
    .bind(mensagemId)
    .all<{ item_id: string; banco_id: string | null }>();
  const comClaim = new Set(criados.flatMap((c) => [c.item_id, c.banco_id]));
  const feitos = itens.filter((i) => comClaim.has(i.id));
  if (feitos.length) {
    const rotulos = feitos.map((i) => `${i.codigo} (${i.nome})`).join(", ");
    await db.batch([
      auditar(db, user, "CLAIM", `deu claim em ${rotulos} (${s.nome})`, s.id, s.comunidade_id),
      notificarEquipe(db, s.comunidade_id, {
        tipo: "CLAIM_NOVO",
        titulo: `novo claim em ${s.nome}`,
        mensagem: `${user.username} pediu ${rotulos}.`,
        link: `/claims?ceg=${s.id}`,
      }),
    ]);
  }
  const { results: meus } = await db
    .prepare(
      `SELECT k.item_id, i.banco_id FROM claims k JOIN ceg_items i ON i.id = k.item_id
        WHERE k.ceg_id = ? AND k.joiner_id = ? AND k.status <> 'REJEITADO'`,
    )
    .bind(s.id, user.id)
    .all<{ item_id: string; banco_id: string | null }>();
  const jaPedi = new Set(meus.flatMap((c) => [c.item_id, c.banco_id]));
  return {
    claims: feitos.length,
    ignorados: itens
      .filter((i) => !comClaim.has(i.id))
      .map((i) => ({
        codigo: i.codigo,
        motivo: jaPedi.has(i.id) ? "você já pediu" : "já confirmado",
      })),
  };
}

/** Itens que podem receber claim nesta sala; nos avulsos, os do banco que estão à venda. */
const itensDaSala = async (db: D1Database, s: Sala) =>
  (
    await db
      .prepare(
        s.avulsos
          ? `SELECT b.id, b.codigo, b.nome ${A_VENDA} AND b.comunidade_id = ?`
          : `SELECT id, codigo, nome FROM ceg_items WHERE ceg_id = ?`,
      )
      .bind(s.avulsos ? s.comunidade_id : s.id)
      .all<ItemCitado>()
  ).results;

/** O chat dos avulsos fica sempre aberto: só o código vira claim, para conversa não virar pedido. */
const citadosNo = (texto: string, s: Sala, itens: ItemCitado[]) =>
  s.avulsos
    ? itensCitados(
        texto,
        itens.map((item) => ({ codigo: item.codigo, nome: "", item })),
      ).map((c) => c.item)
    : itensCitados(texto, itens);

const MensagemSchema = z.object({
  texto: z.string().trim().min(1, "escreva a mensagem.").max(1000, "mensagem longa demais."),
});

/** Mensagem no chat. De joiner, com a rodada aberta, cada item citado vira um claim. */
async function enviarMensagem(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const { texto } = await corpo(request, MensagemSchema);
  const s = await sala(db, user, params["id"]);
  const estado = estadoDa(s);
  if (estado === "ENCERRADA") throw new ErroHttp(409, "rodada encerrada — o chat é só leitura.");
  const citados =
    user.role === "JOINER" && estado === "ABERTA"
      ? citadosNo(texto, s, await itensDaSala(db, s))
      : [];
  return json(await publicar(ctx, s, texto, citados), 201);
}

/** Claim pela vitrine: mesmo caminho do chat. */
async function darClaim(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const { itemId } = await corpo(request, z.object({ itemId: z.string().min(1).max(100) }));
  const s = await sala(db, user, params["id"]);
  const item = (await itensDaSala(db, s)).find((i) => i.id === itemId);
  if (!item) throw naoEncontrado();
  const estado = estadoDa(s);
  if (estado !== "ABERTA") {
    throw new ErroHttp(
      409,
      estado === "AGENDADA"
        ? "os claims ainda não abriram."
        : "a rodada de claims não está aberta.",
    );
  }
  return json(
    await publicar(ctx, s, `claim #${item.codigo} · ${item.nome} (pela vitrine)`, [item]),
    201,
  );
}

/** Claim em um item avulso (`:id` do banco): a CEG interna é criada junto, se for o primeiro. */
async function darClaimAvulso(ctx: Ctx) {
  const { db, user, params } = ctx;
  const item = await db
    .prepare(
      `SELECT b.id, b.codigo, b.nome, b.comunidade_id FROM itens_banco b
        WHERE b.id = ? AND b.na_vitrine = 1 AND b.comunidade_id IN
              (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)`,
    )
    .bind(params["id"], user.id)
    .first<ItemCitado & { comunidade_id: string }>();
  if (!item) throw naoEncontrado();
  const aVenda = await db.prepare(`SELECT 1 ${A_VENDA} AND b.id = ?`).bind(item.id).first();
  if (!aVenda) throw new ErroHttp(409, "este item não está mais disponível.");
  const s: Sala = {
    id: cegDeAvulsos(item.comunidade_id),
    nome: "itens avulsos",
    comunidade_id: item.comunidade_id,
    status: "CHEGOU_BR",
    avulsos: 1,
    abre_em: null,
    fecha_em: null,
  };
  const texto = `claim #${item.codigo} · ${item.nome} (pela vitrine)`;
  return json(await publicar(ctx, s, texto, [item]), 201);
}

// ── Decisão da GOM ──────────────────────────────────────────────────────────

async function claimDaEquipe({ db, user, params }: Ctx) {
  const row = await db
    .prepare(
      `SELECT cl.id, cl.ceg_id, cl.item_id, cl.joiner_id, cl.joiner_username, i.codigo, i.nome
         FROM claims cl JOIN cegs c ON c.id = cl.ceg_id JOIN ceg_items i ON i.id = cl.item_id
        WHERE cl.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{
      id: string;
      ceg_id: string;
      item_id: string;
      joiner_id: string;
      joiner_username: string;
      codigo: string;
      nome: string;
    }>();
  if (!row) throw naoEncontrado();
  return { ...row, rotulo: `${row.codigo} (${row.nome})` };
}

const JA_DECIDIDO = "este claim já foi decidido.";

/** O item fica com a joiner e os outros claims pendentes dele são recusados. */
async function confirmar(ctx: Ctx) {
  const { db, user } = ctx;
  const c = await claimDaEquipe(ctx);
  const agora = agoraIso();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM claims cl JOIN ceg_items i ON i.id = cl.item_id
              WHERE cl.id = ? AND cl.status = 'PENDENTE' AND i.status <> 'CONFIRMADO')`,
      binds: [c.id],
    },
    JA_DECIDIDO,
    [
      db
        .prepare(
          `INSERT INTO notifications (id, user_id, role, type, title, message, link_url)
           SELECT 'ntf_' || lower(hex(randomblob(16))), joiner_id, 'JOINER', 'CLAIM_DECIDIDO',
                  'claim não confirmado', ?, '/claims'
             FROM claims WHERE item_id = ? AND status = 'PENDENTE' AND id <> ?`,
        )
        .bind(`o ${c.rotulo} foi confirmado para outra pessoa da fila. :(`, c.item_id, c.id),
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', motivo = 'item confirmado para outra joiner',
                  decidido_em = ?, decidido_por_id = ?
            WHERE item_id = ? AND status = 'PENDENTE' AND id <> ?`,
        )
        .bind(agora, user.id, c.item_id, c.id),
      db
        .prepare(
          `UPDATE claims SET status = 'CONFIRMADO', decidido_em = ?, decidido_por_id = ? WHERE id = ?`,
        )
        .bind(agora, user.id, c.id),
      db
        .prepare(
          `UPDATE ceg_items SET status = 'CONFIRMADO', claim_id = ?, pagamento = 'PENDENTE',
                  atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(c.id, user.id, agora, c.item_id),
      mensagemSistema(
        db,
        c.ceg_id,
        `${c.joiner_username} · claim do ${c.rotulo} confirmado por ${user.username}`,
      ),
      notificar(db, c.joiner_id, {
        tipo: "CLAIM_DECIDIDO",
        titulo: "claim confirmado",
        mensagem: `seu claim do ${c.rotulo} foi confirmado por ${user.username}. o pagamento aparece em claims.`,
        link: `/claims?ceg=${c.ceg_id}`,
      }),
      auditar(
        db,
        user,
        "CLAIM",
        `confirmou o claim do ${c.rotulo} para ${c.joiner_username}`,
        c.id,
      ),
    ],
  );
  return json({ ok: true });
}

const RejeitarSchema = z.object({ motivo: z.string().trim().max(500).default("") });

async function rejeitar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { motivo } = await corpo(request, RejeitarSchema);
  const c = await claimDaEquipe(ctx);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM claims WHERE id = ? AND status = 'PENDENTE')`,
      binds: [c.id],
    },
    JA_DECIDIDO,
    [
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', decidido_em = ?, decidido_por_id = ?, motivo = ?
            WHERE id = ?`,
        )
        .bind(agoraIso(), user.id, motivo || null, c.id),
      // Sem ninguém na fila o item volta a ficar disponível
      db
        .prepare(
          `UPDATE ceg_items SET status = 'DISPONIVEL' WHERE id = ? AND status = 'RESERVADO'
             AND NOT EXISTS (SELECT 1 FROM claims WHERE item_id = ceg_items.id AND status = 'PENDENTE')`,
        )
        .bind(c.item_id),
      mensagemSistema(
        db,
        c.ceg_id,
        `${c.joiner_username} · claim do ${c.rotulo} rejeitado por ${user.username}`,
      ),
      notificar(db, c.joiner_id, {
        tipo: "CLAIM_DECIDIDO",
        titulo: "claim rejeitado",
        mensagem: `seu claim do ${c.rotulo} foi rejeitado por ${user.username}${motivo ? `: ${motivo}` : "."}`,
        link: `/claims?ceg=${c.ceg_id}`,
      }),
      auditar(
        db,
        user,
        "CLAIM",
        `rejeitou o claim do ${c.rotulo} de ${c.joiner_username}${motivo ? ` (${motivo})` : ""}`,
        c.id,
      ),
    ],
  );
  return json({ ok: true });
}

// ── Avisos de abertura ──────────────────────────────────────────────────────

/**
 * Aviso prévio e abertura das rodadas: roda no cron e a cada leitura das salas. Cada aviso sai
 * uma vez, porque a marca na agenda é a condição da transação.
 */
export async function abrirRodadas(db: D1Database): Promise<void> {
  const agora = agoraIso();
  const { results } = await db
    .prepare(
      `SELECT s.ceg_id, s.abre_em, s.abre_em <= ?1 AS aberta, c.nome, c.comunidade_id
         FROM ceg_schedules s JOIN cegs c ON c.id = s.ceg_id
        WHERE c.status = 'ABERTA' AND s.abertura_enviada = 0
          AND (s.fecha_em IS NULL OR s.fecha_em > ?1)
          AND (s.abre_em <= ?1 OR (s.aviso_enviado = 0 AND s.aviso_minutos > 0
               AND datetime(s.abre_em, '-' || s.aviso_minutos || ' minutes') <= datetime(?1)))
        LIMIT 20`,
    )
    .bind(agora)
    .all<{
      ceg_id: string;
      abre_em: string;
      aberta: number;
      nome: string;
      comunidade_id: string;
    }>();
  for (const r of results) {
    const coluna = r.aberta ? "abertura_enviada" : "aviso_enviado";
    const faltam = Math.max(1, Math.round((Date.parse(r.abre_em) - Date.now()) / 60_000));
    const hora = new Date(r.abre_em).toLocaleTimeString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
    });
    const [tipo, titulo, mensagem] = r.aberta
      ? [
          "CLAIM_ABERTO",
          `claims abertos: ${r.nome}`,
          "corre! digite o código do item no chat da rodada.",
        ]
      : [
          "CLAIM_ABRE_EM_BREVE",
          `claim abre em breve: ${faltam} min`,
          `a rodada de ${r.nome} abre às ${hora}. separe os códigos dos itens que você quer!`,
        ];
    try {
      await transacao(
        db,
        {
          sql: `EXISTS (SELECT 1 FROM ceg_schedules WHERE ceg_id = ? AND abre_em = ? AND ${coluna} = 0)`,
          binds: [r.ceg_id, r.abre_em],
        },
        "já avisado",
        [
          db
            .prepare(
              `UPDATE ceg_schedules SET aviso_enviado = 1, abertura_enviada = ? WHERE ceg_id = ?`,
            )
            .bind(r.aberta ? 1 : 0, r.ceg_id),
          ...(r.aberta
            ? [
                mensagemSistema(
                  db,
                  r.ceg_id,
                  "claims abertos! digite o código ou o nome do item para dar claim",
                ),
              ]
            : []),
          db
            .prepare(
              `INSERT INTO notifications (id, user_id, role, type, title, message, link_url)
               SELECT 'ntf_' || lower(hex(randomblob(16))), joiner_id, 'JOINER', ?, ?, ?, ?
                 FROM comunidade_joiners WHERE comunidade_id = ?`,
            )
            .bind(tipo, titulo, mensagem, `/claims?ceg=${r.ceg_id}`, r.comunidade_id),
        ],
      );
    } catch (e) {
      // 409: outra requisição avisou primeiro
      if (!(e instanceof ErroHttp)) throw e;
    }
  }
}

export const rotasClaims = [
  rota("GET", "/api/claims", EQUIPE_E_JOINER, rodadas),
  rota("GET", "/api/cegs/:id/mensagens", EQUIPE_E_JOINER, mensagens),
  rota("POST", "/api/cegs/:id/mensagens", EQUIPE_E_JOINER, enviarMensagem),
  rota("POST", "/api/cegs/:id/claims", ["JOINER"], darClaim),
  rota("POST", "/api/vitrine/avulsos/:id/claims", ["JOINER"], darClaimAvulso),
  rota("POST", "/api/claims/:id/confirmar", ["GOM"], confirmar),
  rota("POST", "/api/claims/:id/rejeitar", ["GOM"], rejeitar),
];
