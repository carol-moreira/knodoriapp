/** CEGs: leitura, criação, edição, novidades e pagamentos por joiner. */

import { cobrancasPorCeg } from "./cobrancas-ceg";
import { IMAGENS_POR_ENVIO } from "../src/app/lib/imagem-types";
import { z } from "zod";
import {
  CEG_STATUS_META,
  type CegGOM,
  type CegStatus,
  type PagamentoJoiner,
} from "../src/app/components/gom/gerenciamento-cegs/cegs.model";
import type { AuthUser } from "../src/app/lib/auth";
import {
  CEG_ENVIA,
  STATUS_DA_ORIGEM,
  TODOS_STATUS,
  statusNaOrigem,
  voltaDeStatus,
} from "../src/app/lib/ceg-status";
import { moedaDaOrigem, type Origem, type Pais } from "../src/app/lib/origem";
import type { CegPostTipo } from "../src/app/lib/ceg-posts-types";
import { avisoDaVitrine } from "./avisos-vitrine";
import { etapaAoSair } from "./avulsos";
import {
  AgendaSchema,
  ItensNovosSchema,
  TagsSchema,
  codigoRepetido,
  comandoAgenda,
  comIdDoBanco,
  comandosItensNovos,
} from "./itens";
import { auditar, autoria, novoId, transacao, type Aviso } from "./comum";
import { comArquivos, comprovantesPorRef, servirArquivo } from "./comprovantes";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { mensagensDaEquipe } from "./mensagens-prontas";
import { comunidadeAtiva, TODAS, comunidadeDaSessao, rota, type Ctx } from "./rotas";

/**
 * CEGs que a sessão pode ver, como subconsulta de ids:
 *   GOM → as da comunidade · JOINER → na comunidade ativa, todas se participa; senão, as em que tem itens · ADMIN → todas.
 */
export function cegsVisiveis(user: AuthUser): { sql: string; binds: unknown[] } {
  if (user.role === "ADMIN") return { sql: `SELECT id FROM cegs`, binds: [] };
  if (user.role === "GOM") {
    return {
      sql: `SELECT id FROM cegs WHERE comunidade_id = ?`,
      binds: [comunidadeDaSessao(user)],
    };
  }
  return {
    sql: `SELECT id FROM cegs WHERE comunidade_id = ? AND (comunidade_id IN
            (SELECT comunidade_id FROM comunidade_joiners WHERE joiner_id = ?)
          OR id IN (SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?))`,
    binds: [comunidadeAtiva(user), user.id, user.id],
  };
}

interface CegRow {
  id: string;
  codigo: string;
  comunidade_id: string;
  tipo: "CEG" | "CAIXA_MERCARI";
  nome: string;
  origem: Origem;
  pais: Pais | null;
  prazo: string | null;
  status: CegStatus;
  moeda: CegGOM["moeda"];
  avulsos: number;
  tags: string;
  qtd_itens: number;
  qtd_joiners: number;
  atualizado_por_id: string | null;
  atualizado_em: string | null;
  a_nome: string | null;
  a_username: string | null;
  pagamentos_ok_em: string | null;
  pagamentos_ok_por_id: string | null;
  ok_nome: string | null;
  ok_username: string | null;
}

async function listar({ db, user }: Ctx) {
  const visiveis = cegsVisiveis(user);
  const joinerId = user.role === "JOINER" ? user.id : undefined;
  const [cegs, cobrancas, imagens] = await Promise.all([
    db
      .prepare(
        `SELECT v.*, a.nome AS a_nome, a.username AS a_username, k.pagamentos_ok_em,
                k.pagamentos_ok_por_id, o.nome AS ok_nome, o.username AS ok_username
           FROM vw_cegs v JOIN cegs k ON k.id = v.id
           LEFT JOIN users a ON a.id = v.atualizado_por_id
           LEFT JOIN users o ON o.id = k.pagamentos_ok_por_id
          WHERE v.id IN (${visiveis.sql}) ORDER BY v.criado_em DESC, v.codigo DESC`,
      )
      .bind(...visiveis.binds)
      .all<CegRow>(),
    // Quem deve e quanto é assunto da comunidade: não vai para a administração da plataforma
    user.role === "ADMIN" ? null : cobrancasPorCeg(db, visiveis, joinerId),
    db
      .prepare(
        `SELECT id, ceg_id FROM ceg_imagens WHERE ceg_id IN (${visiveis.sql}) ORDER BY em, rowid`,
      )
      .bind(...visiveis.binds)
      .all<{ id: string; ceg_id: string }>(),
  ]);

  const imagensPorCeg = new Map<string, NonNullable<CegGOM["imagens"]>>();
  for (const { id, ceg_id } of imagens.results) {
    const lista = imagensPorCeg.get(ceg_id) ?? [];
    lista.push({ id, url: `/api/ceg-imagens/${id}` });
    imagensPorCeg.set(ceg_id, lista);
  }

  return json(
    cegs.results.map((r): CegGOM => ({
      id: r.id,
      codigo: r.codigo,
      comunidadeId: r.comunidade_id,
      nome: r.nome,
      origem: r.origem,
      pais: r.pais ?? undefined,
      prazo: r.prazo ?? "",
      status: r.status,
      moeda: r.moeda,
      tags: JSON.parse(r.tags) as string[],
      qtdItens: r.qtd_itens,
      qtdJoiners: r.qtd_joiners,
      ...(r.avulsos ? { avulsos: true } : {}),
      ...(r.tipo === "CAIXA_MERCARI" ? { tipo: "CAIXA_MERCARI" as const } : {}),
      imagens: imagensPorCeg.get(r.id),
      cobrancas: cobrancas?.get(r.id) ?? [],
      atualizadoPor: autoria(r.atualizado_por_id, r.a_nome, r.a_username, r.atualizado_em),
      // A conferência é assunto da equipe
      ...(user.role === "GOM" && r.pagamentos_ok_em
        ? {
            pagamentosConfirmados: autoria(
              r.pagamentos_ok_por_id,
              r.ok_nome,
              r.ok_username,
              r.pagamentos_ok_em,
            ),
          }
        : {}),
    })),
  );
}

/** CEG da comunidade da GOM logada, ou 404. A interna, de avulsos, não é editável. */
export async function cegDaEquipe({ db, user }: Ctx, id: string) {
  const row = await db
    .prepare(
      `SELECT id, codigo, nome, tipo, origem, status, comunidade_id, pagamentos_ok_em FROM cegs
        WHERE id = ? AND comunidade_id = ? AND avulsos = 0`,
    )
    .bind(id, comunidadeDaSessao(user))
    .first<{
      id: string;
      codigo: string;
      nome: string;
      tipo: "CEG" | "CAIXA_MERCARI";
      origem: Origem;
      status: CegStatus;
      comunidade_id: string;
      pagamentos_ok_em: string | null;
    }>();
  if (!row) throw naoEncontrado();
  return row;
}

/** Notifica cada joiner com itens na CEG. */
export const notificarJoinersDaCeg = (db: D1Database, cegId: string, a: Aviso) =>
  db
    .prepare(
      `INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
       SELECT 'ntf_' || lower(hex(randomblob(16))), j.joiner_id, 'JOINER', ?, ?, ?, ?, c.comunidade_id
         FROM vw_joiners_da_ceg j JOIN cegs c ON c.id = j.ceg_id
         JOIN comunidades m ON m.id = c.comunidade_id
        WHERE j.ceg_id = ? AND j.joiner_id <> m.gom_id`,
    )
    .bind(a.tipo, a.titulo, a.mensagem, a.link ?? null, cegId);

/** INSERT de uma CEG com o próximo código da comunidade ("CEG-009"). */
export const comandoCriarCeg = (
  db: D1Database,
  user: AuthUser,
  c: {
    id: string;
    comunidadeId: string;
    tipo: "CEG" | "CAIXA_MERCARI";
    nome: string;
    origem: Origem;
    pais?: Pais | null;
    prazo: string;
    status: CegStatus;
    tags?: string[];
  },
) =>
  db
    .prepare(
      `INSERT INTO cegs (id, codigo, comunidade_id, tipo, nome, origem, pais, moeda, prazo, status,
                         atualizado_por_id, atualizado_em, tags)
       SELECT ?1, 'CEG-' || printf('%03d', COALESCE(MAX(CAST(substr(codigo, 5) AS INTEGER)), 0) + 1),
              ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
         FROM cegs WHERE comunidade_id = ?2`,
    )
    .bind(
      c.id,
      c.comunidadeId,
      c.tipo,
      c.nome,
      c.origem,
      c.origem === "INTER" ? c.pais : null,
      moedaDaOrigem(c.origem, c.pais),
      c.prazo,
      c.status,
      user.id,
      agoraIso(),
      JSON.stringify(c.tags ?? []),
    );

const DadosSchema = z.object({
  nome: z.string().trim().min(1, "dê um nome para a CEG.").max(120),
  origem: z.enum(["INTER", "NACIONAL"], { error: "escolha a origem." }),
  pais: z.enum(["INA", "JP", "KR", "CH", "PH"], { error: "escolha o país de origem." }).optional(),
  prazo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "escolha o prazo de encerramento."),
  status: z.enum(TODOS_STATUS),
  /** Ausente: na edição, ficam como estão. */
  tags: TagsSchema.optional(),
});

/** Inter exige o país. A moeda sai da origem: a que vier no corpo é ignorada. */
const origemValida = (d: { origem?: Origem; pais?: Pais }) =>
  d.origem ? !!moedaDaOrigem(d.origem, d.pais) : !d.pais;
const ORIGEM_INVALIDA = "escolha o país de origem.";
const STATUS_INVALIDO = "este status não é da origem escolhida.";

const CriarSchema = DadosSchema.extend({
  itens: ItensNovosSchema.default([]),
  agenda: AgendaSchema.optional(),
})
  .refine(origemValida, ORIGEM_INVALIDA)
  .refine((d) => STATUS_DA_ORIGEM[d.origem].includes(d.status), STATUS_INVALIDO);

/** CEG + itens + agenda em uma transação. */
async function criar({ db, user, request }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const { itens, agenda, ...dados } = await corpo(request, CriarSchema);
  if (agenda && itens.length === 0) {
    throw new ErroHttp(400, "cadastre pelo menos um item para agendar os claims.");
  }
  const repetido = codigoRepetido(itens.map((i) => i.codigo));
  if (repetido) throw new ErroHttp(400, `o código ${repetido} está repetido.`);
  const id = novoId("ceg");
  const novos = comIdDoBanco(itens);
  const avisar = await avisoDaVitrine(
    db,
    user,
    novos.map((i) => i.bancoId),
    { novos: true },
  );
  await db.batch([
    comandoCriarCeg(db, user, { id, comunidadeId, tipo: "CEG", ...dados }),
    ...comandosItensNovos(db, user, { id, comunidadeId }, novos),
    ...(agenda ? [comandoAgenda(db, user, id, agenda)] : []),
    auditar(db, user, "CEG", `criou a CEG ${dados.nome} com ${itens.length} item(ns)`, id),
    ...avisar,
  ]);
  // Na ordem recebida, para a tela enviar as fotos de cada um
  return json({ id, itens: novos.map((i) => i.bancoId) }, 201);
}

/** Status da CEG que valem aviso às joiners. */
const AVISO_STATUS: Partial<Record<CegStatus, string>> = {
  FECHADA: "foi fechada",
  TRANSITO_WH: "está a caminho da warehouse",
  CHEGOU_WH: "chegou na warehouse",
  TRANSITO_BR: "saiu para o Brasil",
  CHEGOU_BR: "chegou no Brasil",
  TRANSITO_GOM: "está a caminho da comunidade",
  CHEGOU_GOM: "chegou na comunidade",
  ENVIOS: "liberou os envios",
  FINALIZADA: "foi finalizada",
};

/** Ids, no banco, dos itens da CEG. */
const itensDoBancoNa = async (db: D1Database, cegId: string) =>
  (
    await db
      .prepare(`SELECT banco_id FROM ceg_items WHERE ceg_id = ? AND banco_id IS NOT NULL`)
      .bind(cegId)
      .all<{ banco_id: string }>()
  ).results.map((r) => r.banco_id);

async function editar(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const dados = await corpo(
    request,
    DadosSchema.partial()
      .refine((d) => Object.keys(d).length > 0, "nada para alterar.")
      .refine(origemValida, ORIGEM_INVALIDA),
  );
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const origem = dados.origem ?? ceg.origem;
  if (dados.status && !STATUS_DA_ORIGEM[origem].includes(dados.status)) {
    throw new ErroHttp(400, STATUS_INVALIDO);
  }
  // Só a origem mudou: o status passa para o equivalente nela
  dados.status ??= origem === ceg.origem ? undefined : statusNaOrigem(ceg.status, origem);
  const mudou = dados.status !== undefined && dados.status !== ceg.status;
  if (mudou && ceg.tipo === "CAIXA_MERCARI") {
    throw new ErroHttp(409, "o status da caixa mercari muda pelas ações da fila.");
  }
  if (dados.origem && ceg.tipo === "CAIXA_MERCARI") {
    throw new ErroHttp(409, "a caixa mercari é sempre inter, do Japão.");
  }
  const volta = mudou && voltaDeStatus(ceg.status, dados.status!, origem);
  const montar = volta ? await mensagensDaEquipe(db, user) : undefined;
  const nome = dados.nome ?? ceg.nome;
  const texto = mudou ? AVISO_STATUS[dados.status!] : undefined;
  // A volta é uma correção: não pode sair com o texto de quem avançou
  const aviso: Aviso | undefined = montar
    ? {
        tipo: "CEG_STATUS",
        titulo: `status corrigido: ${nome}`,
        mensagem: montar("status_corrigido", {
          ceg: nome,
          status: CEG_STATUS_META[dados.status!].label,
        }),
        link: "/cegs",
      }
    : texto
      ? {
          tipo: "CEG_STATUS",
          titulo: `${nome} ${texto}`,
          mensagem: `status da CEG: ${CEG_STATUS_META[dados.status!].label}.`,
          link: dados.status === "ENVIOS" ? "/envios" : "/cegs",
        }
      : undefined;
  // Reaberta, a CEG volta para a vitrine com os itens dela
  const avisar =
    mudou && dados.status === "ABERTA"
      ? await avisoDaVitrine(db, user, await itensDoBancoNa(db, ceg.id))
      : [];
  const semEnvio = mudou && !CEG_ENVIA.includes(dados.status!);
  await transacao(
    db,
    {
      sql: semEnvio
        ? `NOT EXISTS (SELECT 1 FROM envio_itens e JOIN ceg_items i ON i.id = e.ref_id
                        WHERE e.origem = 'CLAIM' AND i.ceg_id = ?)`
        : `? IS NOT NULL`,
      binds: [ceg.id],
    },
    `a ${ceg.nome} tem itens em um envio nacional, então não pode voltar para antes de “${CEG_STATUS_META.ENVIOS.label}”.`,
    [
      db
        .prepare(
          `UPDATE cegs SET nome = COALESCE(?1, nome), prazo = COALESCE(?2, prazo),
                status = COALESCE(?3, status), origem = COALESCE(?4, origem),
                pais = CASE WHEN ?4 IS NULL THEN pais ELSE ?5 END, moeda = COALESCE(?6, moeda),
                tags = COALESCE(?10, tags),
                atualizado_por_id = ?7, atualizado_em = ?8 WHERE id = ?9`,
        )
        .bind(
          dados.nome ?? null,
          dados.prazo ?? null,
          dados.status ?? null,
          dados.origem ?? null,
          dados.origem === "INTER" ? dados.pais : null,
          (dados.origem && moedaDaOrigem(dados.origem, dados.pais)) ?? null,
          user.id,
          agoraIso(),
          ceg.id,
          dados.tags ? JSON.stringify(dados.tags) : null,
        ),
      auditar(
        db,
        user,
        "CEG",
        `${volta ? "corrigiu (voltou o status de)" : "editou"} a CEG ${ceg.nome}: ${Object.entries(
          dados,
        )
          .map(([k, v]) => `${k} “${v}”`)
          .join(", ")}`,
        ceg.id,
      ),
      ...(aviso ? [notificarJoinersDaCeg(db, ceg.id, aviso)] : []),
      ...avisar,
    ],
  );
  return json({ ok: true });
}

/**
 * DELETE /api/cegs/:id?itens=BANCO|EXCLUIR. Só sem compra: claim confirmado, pedido mercari ou
 * repasse são registros de outras pessoas. Claims na fila são cancelados, com aviso.
 */
async function excluir(ctx: Ctx) {
  const { db, env, user, params, url } = ctx;
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const comItens = url.searchParams.get("itens") === "EXCLUIR";
  const { results } = await db
    .prepare(
      `SELECT r2_key AS chave FROM ceg_imagens WHERE ceg_id = ?1
       UNION ALL
       SELECT f.r2_key FROM item_fotos f JOIN ceg_items i ON i.banco_id = f.banco_id
        WHERE i.ceg_id = ?1 AND ?2 = 1`,
    )
    .bind(ceg.id, comItens ? 1 : 0)
    .all<{ chave: string }>();
  const doBanco = `id IN (SELECT value FROM json_each(?))`;
  const ids = await itensDoBancoNa(db, ceg.id);
  const avisar = comItens ? [] : await avisoDaVitrine(db, user, ids);
  await transacao(
    db,
    {
      sql: `NOT EXISTS (SELECT 1 FROM ceg_items WHERE ceg_id = ?1 AND status = 'CONFIRMADO')
        AND NOT EXISTS (SELECT 1 FROM pedidos_mercari WHERE ceg_id = ?1)
        AND NOT EXISTS (SELECT 1 FROM repasses WHERE ceg_id = ?1)
        AND (SELECT COUNT(*) FROM ceg_items WHERE ceg_id = ?1 AND banco_id IS NOT NULL) = ?2`,
      binds: [ceg.id, ids.length],
    },
    "esta CEG tem compras ou repasses e não pode ser excluída.",
    [
      db
        .prepare(
          `INSERT INTO notifications (id, user_id, role, type, title, message, link_url, comunidade_id)
           SELECT 'ntf_' || lower(hex(randomblob(16))), k.joiner_id, 'JOINER', 'CEG_STATUS', ?1, ?2,
                  '/vitrine', c.comunidade_id
             FROM claims k JOIN cegs c ON c.id = k.ceg_id
            WHERE k.ceg_id = ?3 AND k.status = 'PENDENTE' GROUP BY k.joiner_id`,
        )
        .bind(
          `${ceg.nome} foi cancelada`,
          "a equipe excluiu a CEG, e seus claims na fila foram cancelados.",
          ceg.id,
        ),
      // Fora da CEG, o item segue no ponto em que ela estava
      ...(comItens || ceg.status === "ABERTA"
        ? []
        : [
            db
              .prepare(
                `UPDATE itens_banco SET etapa = ${etapaAoSair("c.status")} FROM cegs c
                  WHERE c.id = ? AND itens_banco.${doBanco}`,
              )
              .bind(ceg.id, JSON.stringify(ids)),
          ]),
      db.prepare(`DELETE FROM cegs WHERE id = ?`).bind(ceg.id),
      ...(comItens
        ? [db.prepare(`DELETE FROM itens_banco WHERE ${doBanco}`).bind(JSON.stringify(ids))]
        : []),
      auditar(
        db,
        user,
        "CEG",
        `excluiu a ${ceg.codigo} (${ceg.nome}); ${ids.length} item(ns) ${comItens ? "excluídos junto" : "de volta ao banco"}`,
        ceg.id,
      ),
      ...avisar,
    ],
  );
  await apagarFotos(
    env,
    results.map((r) => r.chave),
  );
  return json({ ok: true });
}

// ── Imagens da CEG ──────────────────────────────────────────────────────────

const assinarCeg = (db: D1Database, user: AuthUser, cegId: string) =>
  db
    .prepare(`UPDATE cegs SET atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`)
    .bind(user.id, agoraIso(), cegId);

/** Multipart com uma ou mais imagens em `arquivo`. A CEG não tem limite: a tela envia em partes. */
async function incluirImagens(ctx: Ctx) {
  const { db, env, user, params, request } = ctx;
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const { arquivos } = await lerImagens(request, IMAGENS_POR_ENVIO);
  if (arquivos.length === 0) throw new ErroHttp(400, "escolha pelo menos uma imagem.");
  const novas = arquivos.map((arquivo) => {
    const id = novoId("cgi");
    return { id, chave: `cegs/${ceg.comunidade_id}/${id}`, arquivo };
  });
  const agora = agoraIso();
  await comArquivos(env, novas, () =>
    db.batch([
      ...novas.map((n) =>
        db
          .prepare(`INSERT INTO ceg_imagens (id, ceg_id, r2_key, por_id, em) VALUES (?,?,?,?,?)`)
          .bind(n.id, ceg.id, n.chave, user.id, agora),
      ),
      assinarCeg(db, user, ceg.id),
      auditar(db, user, "CEG", `incluiu ${novas.length} imagem(ns) na CEG ${ceg.nome}`, ceg.id),
    ]),
  );
  return json({ ok: true }, 201);
}

async function excluirImagem({ db, env, user, params }: Ctx) {
  const img = await db
    .prepare(
      `SELECT i.id, i.r2_key, c.id AS ceg_id, c.nome FROM ceg_imagens i JOIN cegs c ON c.id = i.ceg_id
        WHERE i.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeDaSessao(user))
    .first<{ id: string; r2_key: string; ceg_id: string; nome: string }>();
  if (!img) throw naoEncontrado();
  await db.batch([
    db.prepare(`DELETE FROM ceg_imagens WHERE id = ?`).bind(img.id),
    assinarCeg(db, user, img.ceg_id),
    auditar(db, user, "CEG", `excluiu uma imagem da CEG ${img.nome}`, img.ceg_id),
  ]);
  await apagarFotos(env, [img.r2_key]);
  return json({ ok: true });
}

/** Quem vê a CEG vê as imagens dela. */
async function verImagem({ db, env, user, params }: Ctx) {
  const v = cegsVisiveis(user);
  const img = await db
    .prepare(`SELECT r2_key FROM ceg_imagens WHERE id = ? AND ceg_id IN (${v.sql})`)
    .bind(params["id"], ...v.binds)
    .first<{ r2_key: string }>();
  if (!img) throw naoEncontrado();
  return servirArquivo(env, img.r2_key, { nome: "ceg" });
}

// ── Novidades ───────────────────────────────────────────────────────────────

/** GOM: as da comunidade. Joiner: as das CEGs em que tem itens. */
async function novidades({ db, user }: Ctx) {
  const daGom = user.role === "GOM";
  const { results } = await db
    .prepare(
      `SELECT p.id, p.ceg_id, p.tipo, p.texto, p.data, p.por_id, p.autor,
              u.nome AS u_nome, u.username AS u_username
         FROM ceg_posts p LEFT JOIN users u ON u.id = p.por_id
        WHERE p.ceg_id IN (${
          daGom
            ? `SELECT id FROM cegs WHERE comunidade_id = ?`
            : `SELECT id FROM cegs WHERE comunidade_id = ?
                  AND id IN (SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?)`
        }) ORDER BY p.data DESC LIMIT 500`,
    )
    .bind(...(daGom ? [comunidadeDaSessao(user)] : [comunidadeAtiva(user), user.id]))
    .all<Record<string, string | null>>();
  return json(
    results.map((p) => ({
      id: p["id"],
      cegId: p["ceg_id"],
      tipo: p["tipo"],
      texto: p["texto"],
      data: p["data"],
      autor: p["u_username"] ?? p["autor"],
      por: autoria(p["por_id"], p["u_nome"], p["u_username"], p["data"]),
    })),
  );
}

/** Título da notificação de cada tipo de postagem. */
const TITULO_POST: Record<CegPostTipo, (ceg: string) => string> = {
  COMUNICADO: (ceg) => `novidade na ${ceg}`,
  AVISO: (ceg) => `aviso na ${ceg}`,
  TAXACAO: (ceg) => `${ceg} foi taxada`,
  ALFANDEGA: (ceg) => `${ceg} liberada na alfândega`,
};

const PostSchema = z.object({
  tipo: z.enum(["COMUNICADO", "AVISO", "TAXACAO", "ALFANDEGA"]),
  texto: z.string().trim().min(1, "escreva a novidade.").max(2000, "texto longo demais."),
});

async function publicar(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const { tipo, texto } = await corpo(request, PostSchema);
  const ceg = await cegDaEquipe(ctx, params["id"]);
  const id = novoId("post");
  await db.batch([
    db
      .prepare(
        `INSERT INTO ceg_posts (id, ceg_id, tipo, texto, autor, data, por_id) VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(id, ceg.id, tipo, texto, user.username, agoraIso(), user.id),
    auditar(db, user, "NOVIDADE", `publicou ${tipo.toLowerCase()} em ${ceg.nome}`, id),
    notificarJoinersDaCeg(db, ceg.id, {
      tipo: tipo === "TAXACAO" || tipo === "ALFANDEGA" ? "CEG_STATUS" : "CEG_NOVIDADE",
      titulo: TITULO_POST[tipo](ceg.nome),
      mensagem: texto.length > 90 ? `${texto.slice(0, 90)}…` : texto,
      link: "/cegs",
    }),
  ]);
  return json({ id }, 201);
}

async function excluirNovidade({ db, user, params }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const post = await db
    .prepare(
      `SELECT p.id, p.tipo, c.nome FROM ceg_posts p JOIN cegs c ON c.id = p.ceg_id
        WHERE p.id = ? AND c.comunidade_id = ?`,
    )
    .bind(params["id"], comunidadeId)
    .first<{ id: string; tipo: string; nome: string }>();
  if (!post) throw naoEncontrado();
  await db.batch([
    db.prepare(`DELETE FROM ceg_posts WHERE id = ?`).bind(post.id),
    auditar(db, user, "NOVIDADE", `excluiu ${post.tipo.toLowerCase()} de ${post.nome}`, post.id),
  ]);
  return json({ ok: true });
}

// ── Pagamentos da CEG ───────────────────────────────────────────────────────

/**
 * Quanto cada joiner deve e já pagou em cada CEG, somado dos claims confirmados e dos pedidos
 * mercari (vw_compras, a mesma base do financeiro). O pagamento é marcado em cada item.
 */
async function pagamentos({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT v.ceg_id, v.joiner_id, j.nome, j.username, COUNT(*) AS itens,
              SUM(v.valor_cents) AS total, SUM(CASE WHEN v.pago THEN v.valor_cents ELSE 0 END) AS pago,
              SUM(CASE WHEN v.pago THEN 0 ELSE 1 END) AS abertos,
              MIN(CASE WHEN v.pago THEN NULL ELSE v.data END) AS desde
         FROM vw_compras v JOIN users j ON j.id = v.joiner_id
        WHERE v.comunidade_id = ? AND v.ceg_id IS NOT NULL
        GROUP BY v.ceg_id, v.joiner_id ORDER BY j.nome COLLATE NOCASE`,
    )
    .bind(comunidadeDaSessao(user))
    .all<{
      ceg_id: string;
      joiner_id: string;
      nome: string;
      username: string;
      itens: number;
      abertos: number;
      total: number;
      pago: number;
      desde: string | null;
    }>();
  const porCeg: Record<string, PagamentoJoiner[]> = {};
  for (const r of results) {
    (porCeg[r.ceg_id] ??= []).push({
      joinerId: r.joiner_id,
      joinerNome: r.nome,
      joinerUsername: r.username,
      qtdItens: r.itens,
      qtdEmAberto: r.abertos,
      valorTotal: r.total / 100,
      valorPago: r.pago / 100,
      status: r.desde === null ? "PAGO" : r.pago > 0 ? "PARCIAL" : "PENDENTE",
      emAbertoDesde: r.desde ?? undefined,
    });
  }
  return json(porCeg);
}

/** SQL: a CEG `id` tem compras, e todas estão pagas. Item abandonado não conta (vw_compras). */
export const tudoPago = (id: string) => `(
  EXISTS (SELECT 1 FROM vw_compras WHERE ceg_id = ${id})
  AND NOT EXISTS (SELECT 1 FROM vw_compras WHERE ceg_id = ${id} AND pago = 0))`;

/** A confirmação cai quando um pagamento é desfeito. As cobranças que já saíram ficam. */
export const limparConfirmacao = (db: D1Database, cegId: string) =>
  db
    .prepare(`UPDATE cegs SET pagamentos_ok_em = NULL, pagamentos_ok_por_id = NULL WHERE id = ?`)
    .bind(cegId);

/** Erro com quantos itens faltam pagar e de quem; não faz nada se está tudo pago. */
export async function exigirTudoPago(db: D1Database, cegId: string): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT u.username, SUM(CASE WHEN v.pago THEN 0 ELSE 1 END) AS abertos
         FROM vw_compras v JOIN users u ON u.id = v.joiner_id
        WHERE v.ceg_id = ? GROUP BY v.joiner_id ORDER BY u.username`,
    )
    .bind(cegId)
    .all<{ username: string; abertos: number }>();
  if (!results.length) throw new ErroHttp(409, "ninguém tem item confirmado nesta CEG ainda.");
  const faltam = results.filter((r) => r.abertos > 0);
  if (!faltam.length) return;
  const total = faltam.reduce((t, r) => t + r.abertos, 0);
  const quem = faltam.slice(0, 10).map((r) => `${r.username} (${r.abertos})`);
  if (faltam.length > quem.length) quem.push(`mais ${faltam.length - quem.length}`);
  throw new ErroHttp(
    409,
    `${total === 1 ? "falta 1 pagamento" : `faltam ${total} pagamentos`}: ${quem.join(", ")}.`,
  );
}

/** POST /api/cegs/:id/pagamentos-confirmados: libera a cobrança de frete e taxas. */
async function confirmarPagamentos(ctx: Ctx) {
  const { db, user, params } = ctx;
  const ceg = await cegDaEquipe(ctx, params["id"]);
  await exigirTudoPago(db, ceg.id);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ?1 AND pagamentos_ok_em IS NULL) AND ${tudoPago("?1")}`,
      binds: [ceg.id],
    },
    "os pagamentos já foram confirmados, ou um item novo entrou agora. confira e tente de novo.",
    [
      db
        .prepare(`UPDATE cegs SET pagamentos_ok_em = ?, pagamentos_ok_por_id = ? WHERE id = ?`)
        .bind(agoraIso(), user.id, ceg.id),
      auditar(db, user, "PAGAMENTO", `confirmou todos os pagamentos da ${ceg.nome}`, ceg.id),
    ],
  );
  return json({ ok: true });
}

/** Ninguém é avisado: joiners não veem a confirmação, e nada do que receberam muda. */
async function desfazerPagamentos(ctx: Ctx) {
  const { db, user, params } = ctx;
  const ceg = await cegDaEquipe(ctx, params["id"]);
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM cegs WHERE id = ? AND pagamentos_ok_em IS NOT NULL)`,
      binds: [ceg.id],
    },
    "os pagamentos desta CEG não estão confirmados.",
    [
      limparConfirmacao(db, ceg.id),
      auditar(db, user, "PAGAMENTO", `desfez a confirmação dos pagamentos da ${ceg.nome}`, ceg.id),
    ],
  );
  return json({ ok: true });
}

export const rotasCegs = [
  rota("GET", "/api/cegs", TODAS, listar),
  rota("POST", "/api/cegs", ["GOM"], criar),
  rota("PATCH", "/api/cegs/:id", ["GOM"], editar),
  rota("DELETE", "/api/cegs/:id", ["GOM"], excluir),
  rota("POST", "/api/cegs/:id/imagens", ["GOM"], incluirImagens),
  rota("GET", "/api/ceg-imagens/:id", TODAS, verImagem),
  rota("DELETE", "/api/ceg-imagens/:id", ["GOM"], excluirImagem),
  rota("GET", "/api/novidades", ["GOM", "JOINER"], novidades),
  rota("POST", "/api/cegs/:id/novidades", ["GOM"], publicar),
  rota("DELETE", "/api/novidades/:id", ["GOM"], excluirNovidade),
  rota("GET", "/api/ceg-pagamentos", ["GOM"], pagamentos),
  rota("POST", "/api/cegs/:id/pagamentos-confirmados", ["GOM"], confirmarPagamentos),
  rota("DELETE", "/api/cegs/:id/pagamentos-confirmados", ["GOM"], desfazerPagamentos),
];
