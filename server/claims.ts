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
import { MAX_MENSAGENS_LEITURA } from "../src/app/lib/mensagens-types";
import {
  A_VENDA,
  ETAPA_AVULSO,
  abrirAvulso,
  cegDeAvulsos,
  fotosDe,
  fotosSql,
  grupoDe,
  valorCheio,
} from "./avulsos";
import { exigirRitmo } from "./auth/limite";
import { cegsVisiveis } from "./cegs";
import { comprovantesPorRef } from "./comprovantes";
import {
  auditar,
  autoria,
  notificar,
  notificarEquipe,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { mensagemSistema } from "./itens";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeDaSessao, desdeDe, idDoEnvio, rota, type Ctx } from "./rotas";

const EQUIPE_E_JOINER = ["GOM", "JOINER"] as const;

type Linha = Record<string, string | number | null>;
const txt = (v: Linha[string]) => (v === null ? undefined : String(v));

/**
 * Tudo das rodadas visíveis, menos o chat. Joiner não recebe contato nem pagamento de outras.
 * `?ceg=` traz só uma sala (muda a cada claim, para todo mundo que está nela) e `?abertas=1`, só as
 * que aceitam claim: são as leituras que se repetem, e não podem levar o histórico inteiro junto.
 */
async function rodadas({ db, user, url }: Ctx) {
  const v = cegsVisiveis(user);
  const ceg = url.searchParams.get("ceg");
  if (ceg !== null) {
    v.sql = `SELECT id FROM cegs WHERE id = ? AND id IN (${v.sql})`;
    v.binds = [ceg, ...v.binds];
  } else if (url.searchParams.has("abertas")) {
    v.sql = `SELECT id FROM cegs WHERE (status = 'ABERTA' OR avulsos = 1) AND id IN (${v.sql})`;
  }
  const minha = user.role === "JOINER" ? user.id : null;
  // Antes de consultar: entre duas respostas, a de horário maior nunca é a mais velha
  const lidoEm = agoraIso();
  // Em uma ida só: o banco atende uma chamada por vez
  const lidas = db.batch<Linha>([
    db.prepare(v.sql).bind(...v.binds),
    db
      .prepare(
        `SELECT i.*, cl.joiner_id, u.nome AS u_nome, u.username AS u_username,
                (SELECT c.avulsos FROM cegs c WHERE c.id = i.ceg_id) AS avulso,
                ${fotosSql("i.banco_id")} AS fotos,
                (SELECT ${ETAPA_AVULSO} FROM itens_banco b JOIN cegs c ON c.id = i.ceg_id
                  WHERE b.id = i.banco_id AND c.avulsos = 1) AS etapa,
                (SELECT b.tags FROM itens_banco b WHERE b.id = i.banco_id) AS tags,
                (SELECT b.grupo FROM itens_banco b WHERE b.id = i.banco_id) AS grupo,
                (SELECT b.grupo_kpop FROM itens_banco b WHERE b.id = i.banco_id) AS grupo_kpop
           FROM ceg_items i
           LEFT JOIN claims cl ON cl.id = i.claim_id LEFT JOIN users u ON u.id = i.atualizado_por_id
          WHERE i.ceg_id IN (${v.sql})`,
      )
      .bind(...v.binds),
    db
      .prepare(
        `SELECT s.*, u.nome AS u_nome, u.username AS u_username FROM ceg_schedules s
           LEFT JOIN users u ON u.id = s.por_id WHERE s.ceg_id IN (${v.sql})`,
      )
      .bind(...v.binds),
    db
      .prepare(
        `SELECT c.*, u.nome AS u_nome, u.username AS u_username FROM claims c
           LEFT JOIN users u ON u.id = c.decidido_por_id WHERE c.ceg_id IN (${v.sql})
          -- De quem é o item que a equipe pôs no próprio nome, só ela vê
          ${minha ? "AND (c.da_equipe = 0 OR c.joiner_id = ?)" : ""}`,
      )
      .bind(...v.binds, ...(minha ? [minha] : [])),
    db
      .prepare(
        `SELECT ref_id, valor_cents FROM vw_debitos WHERE tipo = 'ATRASO' AND origem = 'CLAIM'
            AND comunidade_id = ? ${minha ? "AND joiner_id = ?" : ""}`,
      )
      .bind(user.comunidadeId ?? null, ...(minha ? [minha] : [])),
    haRodadaDevida(db),
  ]);
  const [[cegs, itens, agendas, claims, atrasos, devidas], comprovantes] = await Promise.all([
    lidas,
    comprovantesPorRef(
      db,
      "CEG_ITEM",
      { sql: `SELECT id FROM ceg_items WHERE ceg_id IN (${v.sql})`, binds: v.binds },
      minha ?? undefined,
    ),
  ]);
  if (ceg !== null && !cegs.results.length) throw naoEncontrado();
  const atraso = new Map(
    atrasos.results.map((a) => [String(a["ref_id"]), Number(a["valor_cents"]) / 100]),
  );
  if (devidas.results.length) await abrirRodadas(db);
  return json({
    agora: agoraIso(),
    lidoEm,
    cegs: cegs.results.map((c) => String(c["id"])),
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
        valorCheio: valorCheio(Number(r["valor_cents"]), r["valor_cheio_cents"] as number | null),
        // Avulso de outra pessoa pode já ter saído da vitrine
        fotos: meu || !r["avulso"] ? fotosDe(r["fotos"] as string) : undefined,
        status: r["status"] as CegItem["status"],
        claimId: txt(r["claim_id"]),
        // O status muda com o pagamento: de item alheio, joiner não recebe
        etapa: meu ? (txt(r["etapa"]) as CegItem["etapa"]) : undefined,
        tags: JSON.parse(txt(r["tags"]) ?? "[]") as string[],
        grupo: grupoDe(r["grupo"] as string | null),
        grupoKpop: txt(r["grupo_kpop"]),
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
              atraso: atraso.get(id),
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

/** Sala da CEG: equipe da comunidade ou joiner que participa dela; sem linha, 404. */
const consultaSala = (db: D1Database, user: AuthUser, cegId: string) =>
  db
    .prepare(
      `SELECT c.id, c.nome, c.comunidade_id, c.status, c.avulsos, s.abre_em, s.fecha_em FROM cegs c
         LEFT JOIN ceg_schedules s ON s.ceg_id = c.id
        WHERE c.id = ? AND c.tipo = 'CEG' AND ${
          user.role === "GOM"
            ? "c.comunidade_id = ?"
            : "c.comunidade_id IN (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)"
        }`,
    )
    .bind(cegId, user.role === "GOM" ? comunidadeDaSessao(user) : user.id);

/** A sala e os itens dela que podem receber claim, em uma ida ao banco. */
async function salaComItens({ db, user, params }: Ctx): Promise<{ s: Sala; itens: ItemCitado[] }> {
  const [salas, itens] = await db.batch([
    consultaSala(db, user, params["id"]),
    db.prepare(`SELECT id, codigo, nome FROM ceg_items WHERE ceg_id = ?`).bind(params["id"]),
  ]);
  const s = salas.results[0] as Sala | undefined;
  if (!s) throw naoEncontrado();
  // Nos avulsos valem os itens do banco que estão à venda
  return {
    s,
    itens: s.avulsos ? await avulsosAVenda(db, s) : (itens.results as ItemCitado[]),
  };
}

type Estado = "SEM_AGENDA" | "AGENDADA" | "ABERTA" | "ENCERRADA";
function estadoDa(s: Sala, agora = agoraIso()): Estado {
  // Os avulsos não têm rodada: aceitam claim a qualquer hora
  if (s.avulsos) return "ABERTA";
  if (!s.abre_em) return "SEM_AGENDA";
  if (s.status !== "ABERTA" || (s.fecha_em && agora >= s.fecha_em)) return "ENCERRADA";
  return agora >= s.abre_em ? "ABERTA" : "AGENDADA";
}

interface MensagemRow {
  id: string;
  ceg_id: string;
  autor_id: string;
  username: string;
  texto: string;
  data: string;
  tipo: ClaimMensagem["tipo"];
  claim_ids: string;
}

const MENSAGEM_SQL = `SELECT m.id, m.ceg_id, m.autor_id, COALESCE(u.username, m.autor_username) AS username,
         m.texto, m.data, m.tipo,
         (SELECT json_group_array(id) FROM (SELECT id FROM claims
           WHERE mensagem_id = m.id ORDER BY seq)) AS claim_ids
    FROM claim_mensagens m LEFT JOIN users u ON u.id = m.autor_id`;

function lerMensagem(m: MensagemRow): ClaimMensagem {
  const claimIds = JSON.parse(m.claim_ids) as string[];
  return {
    id: m.id,
    cegId: m.ceg_id,
    autorId: m.autor_id,
    autorUsername: m.username,
    texto: m.texto,
    data: m.data,
    tipo: m.tipo,
    claimIds: claimIds.length ? claimIds : undefined,
  };
}

/** As mais recentes; com `?desde=`, só as que chegaram desse instante em diante. */
async function mensagens(ctx: Ctx) {
  const { db, user, params } = ctx;
  const [salas, msgs, devidas] = await db.batch([
    consultaSala(db, user, params["id"]),
    db
      .prepare(
        `${MENSAGEM_SQL} WHERE m.ceg_id = ? AND m.data >= ?
            ${user.role === "GOM" ? "" : "AND (m.da_equipe = 0 OR m.autor_id = ?)"}
          ORDER BY m.data DESC, m.rowid DESC LIMIT ${MAX_MENSAGENS_LEITURA}`,
      )
      .bind(params["id"], desdeDe(ctx), ...(user.role === "GOM" ? [] : [user.id])),
    haRodadaDevida(db),
  ]);
  if (!salas.results.length) throw naoEncontrado();
  // O aviso de abertura entra na próxima leitura, segundos depois
  if (devidas.results.length) await abrirRodadas(db);
  return json((msgs.results as MensagemRow[]).reverse().map(lerMensagem));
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
 * não geram claim, mesmo que mudem no meio do caminho. Repetir o `envioId` (a resposta se perdeu
 * no caminho) devolve o que já foi gravado, sem outra mensagem nem outro claim.
 */
async function publicar(
  { db, user }: Ctx,
  s: Sala,
  texto: string,
  itens: ItemCitado[],
  envioId?: string,
) {
  await exigirRitmo(db, user.id, "claim");
  const mensagemId = envioId ? `cmsg_${envioId}` : novoId("cmsg");
  // Nos avulsos o item vem do banco e entra na CEG interna agora, na mesma transação
  const abrir = s.avulsos ? itens.flatMap((i) => abrirAvulso(db, s.comunidade_id, i.id)) : [];
  const agoraSql = `strftime('%Y-%m-%dT%H:%M:%fZ','now')`;
  // Lidas na mesma transação, em seguida: a mensagem, os claims dela e os meus nesta sala
  const leituras = [
    db
      .prepare(`${MENSAGEM_SQL} WHERE m.id = ? AND m.autor_id = ? AND m.ceg_id = ?`)
      .bind(mensagemId, user.id, s.id),
    db
      .prepare(
        `SELECT k.item_id, i.banco_id, k.mensagem_id FROM claims k
           JOIN ceg_items i ON i.id = k.item_id
          WHERE k.ceg_id = ? AND k.joiner_id = ?
            AND (k.mensagem_id = ? OR k.status <> 'REJEITADO')`,
      )
      .bind(s.id, user.id, mensagemId),
  ];
  const escritas = [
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
  ];
  let repetida = false;
  let lidas: D1Result[];
  try {
    lidas = (await db.batch([...escritas, ...leituras])).slice(escritas.length);
  } catch (e) {
    if (!envioId || !violouUnique(e, "claim_mensagens.id")) throw e;
    repetida = true;
    lidas = await db.batch(leituras);
  }
  const gravada = lidas[0].results[0] as MensagemRow | undefined;
  // O id repetido não é de uma mensagem desta conta nesta sala
  if (!gravada) throw naoEncontrado();
  const meus = lidas[1].results as {
    item_id: string;
    banco_id: string | null;
    mensagem_id: string;
  }[];
  const criados = meus.filter((c) => c.mensagem_id === mensagemId);
  const comClaim = new Set(criados.flatMap((c) => [c.item_id, c.banco_id]));
  const feitos = itens.filter((i) => comClaim.has(i.id));
  if (feitos.length && !repetida) {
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
  const jaPedi = new Set(meus.flatMap((c) => [c.item_id, c.banco_id]));
  return {
    mensagem: lerMensagem(gravada),
    claims: criados.length,
    ignorados: itens
      .filter((i) => !comClaim.has(i.id))
      .map((i) => ({
        codigo: i.codigo,
        motivo: jaPedi.has(i.id) ? "você já pediu" : "já confirmado",
      })),
  };
}

const avulsosAVenda = async (db: D1Database, s: Sala) =>
  (
    await db
      .prepare(`SELECT b.id, b.codigo, b.nome ${A_VENDA} AND b.comunidade_id = ?`)
      .bind(s.comunidade_id)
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
  envioId: idDoEnvio,
  texto: z.string().trim().min(1, "escreva a mensagem.").max(1000, "mensagem longa demais."),
});

/** Mensagem no chat. De joiner, com a rodada aberta, cada item citado vira um claim. */
async function enviarMensagem(ctx: Ctx) {
  const { user, request } = ctx;
  const { texto, envioId } = await corpo(request, MensagemSchema);
  const { s, itens } = await salaComItens(ctx);
  const estado = estadoDa(s);
  if (estado === "ENCERRADA") throw new ErroHttp(409, "rodada encerrada — o chat é só leitura.");
  const citados = user.role === "JOINER" && estado === "ABERTA" ? citadosNo(texto, s, itens) : [];
  return json(await publicar(ctx, s, texto, citados, envioId), 201);
}

/** Claim pela vitrine: mesmo caminho do chat. */
async function darClaim(ctx: Ctx) {
  const { itemId } = await corpo(ctx.request, z.object({ itemId: z.string().min(1).max(100) }));
  const { s, itens } = await salaComItens(ctx);
  const item = itens.find((i) => i.id === itemId);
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
    status: "ENVIOS",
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
  const montar = await mensagensDaEquipe(db, user);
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
          `INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
           SELECT 'ntf_' || lower(hex(randomblob(16))), joiner_id, 'JOINER', 'CLAIM_DECIDIDO',
                  'claim não confirmado', ?, '/claims', ?
             FROM claims WHERE item_id = ? AND status = 'PENDENTE' AND id <> ?`,
        )
        .bind(
          montar("claim_outra_pessoa", { item: c.rotulo }),
          comunidadeDaSessao(user),
          c.item_id,
          c.id,
        ),
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', motivo = 'item confirmado para outra pessoa',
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
        comunidadeId: comunidadeDaSessao(user),
        tipo: "CLAIM_DECIDIDO",
        titulo: "claim confirmado",
        mensagem: montar("claim_confirmado", { item: c.rotulo }),
        link: "/compras",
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
  const montar = await mensagensDaEquipe(db, user);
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
        comunidadeId: comunidadeDaSessao(user),
        tipo: "CLAIM_DECIDIDO",
        titulo: "claim rejeitado",
        mensagem:
          montar("claim_rejeitado", { item: c.rotulo }) + (motivo ? ` motivo: ${motivo}` : ""),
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

/** Rodadas com aviso prévio ou abertura por avisar em ?1. */
const DEVIDAS = `FROM ceg_schedules s JOIN cegs c ON c.id = s.ceg_id
  WHERE c.status = 'ABERTA' AND s.abertura_enviada = 0
    AND (s.fecha_em IS NULL OR s.fecha_em > ?1)
    AND (s.abre_em <= ?1 OR (s.aviso_enviado = 0 AND s.aviso_minutos > 0
         AND datetime(s.abre_em, '-' || s.aviso_minutos || ' minutes') <= datetime(?1)))`;

/** As leituras das salas só perguntam (junto com as outras consultas); quase nunca há o que abrir. */
const haRodadaDevida = (db: D1Database) =>
  db.prepare(`SELECT 1 ${DEVIDAS} LIMIT 1`).bind(agoraIso());

/**
 * Aviso prévio e abertura das rodadas: roda no cron e quando uma leitura das salas encontra algo
 * a avisar. Cada aviso sai uma vez, porque a marca na agenda é a condição da transação.
 */
export async function abrirRodadas(db: D1Database): Promise<void> {
  const agora = agoraIso();
  const { results } = await db
    .prepare(
      `SELECT s.ceg_id, s.abre_em, s.abre_em <= ?1 AS aberta, c.nome, c.comunidade_id
         ${DEVIDAS} LIMIT 20`,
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
          "corre! envie o seu rascunho ou digite o código do item no chat da rodada.",
        ]
      : [
          "CLAIM_ABRE_EM_BREVE",
          `claim abre em breve: ${faltam} min`,
          `a rodada de ${r.nome} abre às ${hora}. entre no chat e já separe os itens que você quer!`,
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
              `INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
               SELECT 'ntf_' || lower(hex(randomblob(16))), joiner_id, 'JOINER', ?, ?, ?, ?, comunidade_id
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
