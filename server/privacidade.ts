/**
 * Privacidade da própria conta: aceite dos documentos, cópia dos dados e exclusão.
 *
 * Fica em /api/auth porque precisa funcionar também para quem ainda não aceitou os termos: quem
 * discorda deles continua podendo levar os dados e excluir a conta.
 */

import { z } from "zod";
import { avisarIdade, ehMaior, erroNascimento, idadeDe } from "../src/app/lib/auth";
import {
  DIAS_EXCLUSAO,
  VERSOES,
  dataExclusao,
  type DocumentoAceite,
  type SituacaoExclusao,
} from "../src/app/lib/legal";
import { avisarUmaVez, naoEnviado } from "./alertas";
import { conferirSenha } from "./auth/cripto";
import { LIMITES, LOGINS_DA_CONTA, chaveLogin, tentar, zerar } from "./auth/limite";
import type { SessaoAtual } from "./auth/sessao";
import { auditar, notificar, notificarEquipe, transacao } from "./comum";
import { chavesDe } from "./feedbacks";
import { ErroHttp, agoraIso, corpo, json, type WorkerEnv } from "./http";

// ── Aceite ──────────────────────────────────────────────────────────────────

export const MSG_VERSAO = "os termos mudaram. recarregue a página e leia a versão nova.";

/** A versão enviada tem que ser a que está em vigor: ninguém aceita um texto que não viu. */
export const versaoAtual = (doc: DocumentoAceite) => z.literal(VERSOES[doc], { error: MSG_VERSAO });

export const nascimento = z
  .string({ error: "informe a sua data de nascimento." })
  .superRefine((v, ctx) => {
    const message = erroNascimento(v);
    if (message) ctx.addIssue({ code: "custom", message });
  });

/** Grava o aceite da versão em vigor. `se` limita a gravação (ex.: só se o cadastro valeu). */
export const gravarAceite = (
  db: D1Database,
  userId: string,
  doc: DocumentoAceite,
  maior: boolean,
  se: { sql: string; binds: unknown[] } = { sql: "1", binds: [] },
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT OR IGNORE INTO aceites (user_id, documento, versao, maior_idade, em)
       SELECT ?, ?, ?, ?, ? WHERE ${se.sql}`,
    )
    .bind(userId, doc, VERSOES[doc], maior ? 1 : 0, agoraIso(), ...se.binds);

const AceiteSchema = z.object({
  versoes: z.object({
    TERMOS: versaoAtual("TERMOS").optional(),
    GOM: versaoAtual("GOM").optional(),
  }),
  nascimento: nascimento.optional(),
});

/** POST /api/auth/aceite: contas antigas ou versão nova dos documentos. */
export async function aceitar(request: Request, env: WorkerEnv, { user, row }: SessaoAtual) {
  const { versoes, nascimento: data } = await corpo(request, AceiteSchema);
  const docs = user.aceitesPendentes;
  if (docs.some((d) => !versoes[d]))
    throw new ErroHttp(400, "aceite os documentos para continuar.");
  if (!docs.length) return;
  if (docs.includes("TERMOS") && !user.temNascimento && !data) {
    throw new ErroHttp(400, "informe a sua data de nascimento.");
  }
  const maior = ehMaior(row.nascimento ?? data);
  const idade = row.nascimento ? null : idadeDe(data);
  // Quem já estava em uma comunidade antes de o app pedir a data: a equipe fica sabendo agora
  const comunidades = avisarIdade(idade)
    ? (
        await env.DB.prepare(
          `SELECT comunidade_id AS id FROM comunidade_joiners WHERE joiner_id = ?`,
        )
          .bind(user.id)
          .all<{ id: string }>()
      ).results
    : [];
  await env.DB.batch([
    ...comunidades.map((c) =>
      notificarEquipe(env.DB, c.id, {
        tipo: "MODERACAO",
        titulo: `joiner com ${idade} anos`,
        mensagem: `${row.username} informou ter ${idade} anos.`,
        link: "/membros",
      }),
    ),
    ...docs.map((d) => gravarAceite(env.DB, user.id, d, d === "TERMOS" && maior)),
    // Informada uma vez: um aceite seguinte não troca a data
    ...(data
      ? [
          env.DB.prepare(
            `UPDATE users SET nascimento = ? WHERE id = ? AND nascimento IS NULL`,
          ).bind(data, user.id),
        ]
      : []),
  ]);
}

// ── Cópia dos dados ─────────────────────────────────────────────────────────

/** Cada parte do arquivo: ?1 é sempre a própria conta. Nunca traz dados de outras pessoas. */
const PARTES: Record<string, string> = {
  conta: `SELECT nome, username, email, email_verificado, telefone, nascimento, faves, wishlist_url, perfil_privado, telefone_visivel, push_desligados, avatar_url,
            role AS papel, criado_em, ultima_atividade, whatsapp_pagamentos_em,
            exclusao_pedida_em, google_sub IS NOT NULL AS entra_com_google FROM users WHERE id = ?1`,
  capa_do_perfil: `SELECT imagem, atualizado_em FROM perfil_capas WHERE user_id = ?1`,
  aceites: `SELECT documento, versao, maior_idade, em FROM aceites WHERE user_id = ?1`,
  usernames_anteriores: `SELECT de, para, em FROM username_historico WHERE user_id = ?1 ORDER BY em`,
  tutorial: `SELECT role AS papel, vistos AS assuntos_vistos, passo AS parou_em, em
               FROM tutoriais WHERE user_id = ?1`,
  sessoes: `SELECT criada_em, ultimo_uso, expira_em, ip, user_agent AS navegador,
              (SELECT nome FROM comunidades c WHERE c.id = comunidade_id) AS comunidade_ativa
              FROM sessoes WHERE user_id = ?1 ORDER BY criada_em`,
  aparelhos_com_push: `SELECT user_agent AS navegador, criado_em FROM push_subscriptions WHERE user_id = ?1`,
  comunidades: `SELECT c.nome, j.desde FROM comunidade_joiners j
                  JOIN comunidades c ON c.id = j.comunidade_id WHERE j.joiner_id = ?1`,
  equipe: `SELECT c.nome AS comunidade, m.papel, m.adicionado_em FROM comunidade_membros m
             JOIN comunidades c ON c.id = m.comunidade_id WHERE m.user_id = ?1`,
  recebimento_das_minhas_comunidades: `SELECT nome AS comunidade, pix_tipo, pix_chave, pix_nome, pix_cidade,
             whatsapp FROM comunidades WHERE gom_id = ?1`,
  pedidos_de_entrada: `SELECT c.nome AS comunidade, p.papel, p.status, p.criado_em, p.decidido_em
                         FROM comunidade_pedidos p JOIN comunidades c ON c.id = p.comunidade_id
                        WHERE p.joiner_id = ?1`,
  cadastros_de_comunidade: `SELECT nome, instagram, mensagem, status, resposta, criado_em, decidido_em
                              FROM comunidade_cadastros WHERE user_id = ?1`,
  claims: `SELECT c.nome AS ceg, i.codigo, i.nome AS item, i.valor_cents AS valor_centavos, k.status,
             k.motivo, k.criado_em, k.joiner_nome AS nome_no_claim, k.joiner_telefone AS telefone_no_claim
             FROM claims k JOIN ceg_items i ON i.id = k.item_id JOIN cegs c ON c.id = k.ceg_id
            WHERE k.joiner_id = ?1 ORDER BY k.criado_em`,
  mensagens_nas_salas_de_claims: `SELECT c.nome AS ceg, m.texto, m.data FROM claim_mensagens m
             JOIN cegs c ON c.id = m.ceg_id WHERE m.autor_id = ?1 ORDER BY m.data`,
  pedidos_mercari: `SELECT p.id, p.link_mercari, p.nome_item, p.valor_jpy, p.valor_brl_cents AS valor_centavos,
             p.forma_pagamento, p.parcelas, p.status, p.data_solicitacao, p.rastreio,
             (SELECT json_group_array(json_object('tipo', x.item_key, 'quantidade', x.quantidade))
                FROM pedido_mercari_itens x WHERE x.pedido_id = p.id) AS itens
             FROM pedidos_mercari p WHERE p.joiner_id = ?1 ORDER BY p.data_solicitacao`,
  fretes_e_taxas: `SELECT c.nome AS ceg, j.itens, j.frete_cents AS frete_centavos,
             j.taxa_cents AS taxas_centavos, b.data, b.vence_em, j.pago_em
             FROM ceg_cobranca_joiners j JOIN ceg_cobrancas b ON b.id = j.cobranca_id
             JOIN cegs c ON c.id = b.ceg_id WHERE j.joiner_id = ?1 ORDER BY b.data`,
  taxas_de_atraso: `SELECT CASE contexto WHEN 'CEG_ITEM' THEN 'item' ELSE 'frete e taxas' END AS sobre,
             valor_cents AS valor_centavos, em FROM multas_atraso WHERE joiner_id = ?1 ORDER BY em`,
  pagamentos_por_ceg: `SELECT c.nome AS ceg, p.valor_total_cents AS total_centavos,
             p.valor_pago_cents AS pago_centavos, p.status, p.data_vencimento
             FROM ceg_pagamentos p JOIN cegs c ON c.id = p.ceg_id WHERE p.joiner_id = ?1`,
  comprovantes: `SELECT contexto, nome, tipo, tamanho, em, '/api/comprovantes/' || id AS arquivo
             FROM comprovantes WHERE joiner_id = ?1 ORDER BY em`,
  cobrancas_recebidas: `SELECT valor_cents AS valor_centavos, mensagem, canal, data
             FROM cobrancas WHERE joiner_id = ?1 ORDER BY data`,
  repasses: `SELECT item_descricao AS item, valor_cents AS valor_centavos, status, data_solicitacao,
             decidido_em, CASE WHEN remetente_id = ?1 THEN motivo END AS motivo_da_recusa,
             CASE WHEN remetente_id = ?1 THEN 'enviado' ELSE 'recebido' END AS sentido,
             CASE WHEN remetente_id = ?1 THEN observacao END AS observacao
             FROM repasses WHERE remetente_id = ?1 OR destinatario_id = ?1 ORDER BY data_solicitacao`,
  envios: `SELECT COALESCE(e.modalidade, 'frete combinado com a equipe') AS modalidade, e.joiner_nome AS nome, e.joiner_telefone AS telefone, e.cep, e.rua,
             e.numero, e.complemento, e.bairro, e.cidade, e.estado, e.observacao,
             e.frete_cents AS frete_centavos, e.rastreio, e.status, e.criado_em,
             (SELECT json_group_array(i.descricao) FROM envio_itens i WHERE i.envio_id = e.id) AS itens
             FROM envios e WHERE e.joiner_id = ?1 ORDER BY e.criado_em`,
  feedbacks: `SELECT CASE f.tipo WHEN 'ITEM' THEN 'item' WHEN 'ENVIO' THEN 'envio'
                       ELSE 'imagem incluída pela equipe' END AS sobre,
             c.nome AS comunidade, f.descricao AS item, f.nota AS estrelas, f.texto AS comentario,
             CASE WHEN f.r2_key IS NOT NULL THEN '/api/feedbacks/' || f.id || '/foto' END AS foto,
             f.em, f.editado_em, f.oculto_em
             FROM feedbacks f JOIN comunidades c ON c.id = f.comunidade_id
            WHERE f.por_id = ?1 ORDER BY f.em`,
  anuncios: `SELECT a.tipo, COALESCE(a.ceg_item_id, a.pedido_id) IS NOT NULL AS repasse, a.titulo, a.descricao, a.valor_cents AS valor_centavos,
             a.contato, a.criado_em, a.editado_em, a.oculto_em,
             (SELECT json_group_array(json_object('nome', i.nome, 'valor_centavos', i.valor_cents,
                                                  'situacao', i.status))
                FROM anuncio_itens i WHERE i.anuncio_id = a.id) AS itens,
             (SELECT json_group_array('/api/anuncio-fotos/' || f.id) FROM anuncio_fotos f
               WHERE f.anuncio_id = a.id) AS imagens
             FROM anuncios a
            WHERE a.autor_id = ?1 ORDER BY a.criado_em`,
  interesses_em_anuncios: `SELECT x.telefone AS mostra_o_telefone, x.contato, x.em
             FROM anuncio_interesses x WHERE x.interessado_id = ?1 ORDER BY x.em`,
  mensagens_diretas_enviadas: `SELECT m.texto, m.data,
             (SELECT json_group_array('/api/mensagens/imagens/' || i.id) FROM mensagem_imagens i
               WHERE i.mensagem_id = m.id) AS imagens
             FROM mensagens m WHERE COALESCE(m.enviado_por_id, m.autor_id) = ?1 ORDER BY m.data`,
  mensagens_enviadas_ao_suporte: `SELECT m.texto, m.data,
             (SELECT json_group_array('/api/suporte/imagens/' || i.id) FROM suporte_imagens i
               WHERE i.mensagem_id = m.id) AS imagens
             FROM suporte_mensagens m WHERE m.autor_id = ?1 ORDER BY m.data`,
  notificacoes: `SELECT title AS titulo, message AS mensagem, created_at AS data
             FROM notifications WHERE user_id = ?1 ORDER BY created_at`,
};

/** Colunas que o SQLite devolve como texto JSON. */
const JSON_COLS = ["push_desligados", "itens", "imagens", "assuntos_vistos"];

/** GET /api/auth/dados: arquivo JSON com o que o app guarda sobre a conta. */
export async function exportarDados({ DB }: WorkerEnv, { user }: SessaoAtual) {
  if (!(await tentar(DB, `dados:${user.id}`, LIMITES.dados))) {
    throw new ErroHttp(429, "você já baixou seus dados há pouco. tente de novo mais tarde.");
  }
  const nomes = Object.keys(PARTES);
  const partes = await DB.batch<Record<string, unknown>>(
    nomes.map((n) => DB.prepare(PARTES[n]).bind(user.id)),
  );
  const dados = Object.fromEntries(
    nomes.map((n, i) => [
      n,
      partes[i].results.map((linha) => {
        for (const c of JSON_COLS) {
          if (typeof linha[c] === "string") linha[c] = JSON.parse(linha[c]);
        }
        return linha;
      }),
    ]),
  );
  const arquivo = {
    gerado_em: agoraIso(),
    leia_me: [
      "Estes são os dados que a KNODORI guarda sobre a sua conta. Valores estão em centavos e datas em UTC.",
      "Os endereços que começam com /api abrem no site da KNODORI, com a sua conta conectada.",
      "Não estão aqui, porque envolvem outras pessoas: mensagens que você recebeu, pedidos de moderação e o registro de ações da equipe. Peça pelo contato da política de privacidade.",
    ],
    ...dados,
  };
  return new Response(JSON.stringify(arquivo, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="knodori-meus-dados-${agoraIso().slice(0, 10)}.json"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

// ── Exclusão ────────────────────────────────────────────────────────────────
// A pessoa pede, e os dados só são apagados DIAS_EXCLUSAO dias depois, pelo cron. Até lá a conta
// funciona normalmente e o pedido pode ser cancelado. Nada mais no app apaga os dados de uma conta.

const ENTREGUE = (origem: "MERCARI" | "CLAIM", ref: string) => `EXISTS (
  SELECT 1 FROM envio_itens x JOIN envios v ON v.id = x.envio_id
   WHERE x.origem = '${origem}' AND x.ref_id = ${ref} AND v.status IN ('ENTREGUE','FEEDBACK_FEITO'))`;

/** O que impede a exclusão (?1 = conta). Tudo aqui envolve dinheiro ou entrega com outra pessoa. */
const IMPEDIMENTOS: { se: string; texto: string }[] = [
  {
    se: `EXISTS (SELECT 1 FROM users WHERE id = ?1 AND role = 'ADMIN')`,
    texto: "contas de admin da plataforma não são excluídas por aqui.",
  },
  {
    se: `EXISTS (SELECT 1 FROM comunidades WHERE gom_id = ?1)`,
    texto:
      "sua conta é responsável por uma comunidade, com registros de outras pessoas. peça o encerramento pelo contato da política de privacidade.",
  },
  {
    se: `EXISTS (SELECT 1 FROM vw_debitos WHERE joiner_id = ?1)`,
    texto: "há pagamentos em aberto. veja em financeiro.",
  },
  {
    se: `EXISTS (SELECT 1 FROM pedidos_mercari p WHERE p.joiner_id = ?1 AND p.status = 'PENDENTE'
           AND EXISTS (SELECT 1 FROM comprovantes k
                        WHERE k.contexto = 'PEDIDO_MERCARI' AND k.ref_id = p.id))`,
    texto: "há um comprovante esperando a conferência da equipe.",
  },
  {
    se: `(EXISTS (SELECT 1 FROM pedidos_mercari p WHERE p.joiner_id = ?1
            AND p.status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO')
            AND NOT ${ENTREGUE("MERCARI", "p.id")})
          OR EXISTS (SELECT 1 FROM ceg_items i JOIN claims k ON k.id = i.claim_id
            WHERE k.joiner_id = ?1 AND i.status = 'CONFIRMADO' AND i.abandonado = 0
              AND i.pagamento = 'PAGO' AND NOT ${ENTREGUE("CLAIM", "i.id")}))`,
    texto: "há itens pagos que ainda não foram entregues.",
  },
  {
    se: `EXISTS (SELECT 1 FROM envios WHERE joiner_id = ?1
           AND status NOT IN ('ENTREGUE','FEEDBACK_FEITO'))`,
    texto: "há um envio em andamento.",
  },
  {
    se: `EXISTS (SELECT 1 FROM repasses WHERE status = 'PENDENTE'
           AND (remetente_id = ?1 OR destinatario_id = ?1))`,
    texto: "há um repasse esperando a confirmação da equipe.",
  },
  {
    se: `EXISTS (SELECT 1 FROM moderacao_solicitacoes WHERE joiner_id = ?1 AND status = 'PENDENTE')`,
    texto: "há uma análise em aberto sobre a conta. fale com a gente pelo contato da política.",
  },
];

/** GET /api/auth/exclusao: o que falta resolver antes de excluir. */
export async function situacaoExclusao({ DB }: WorkerEnv, { user }: SessaoAtual) {
  const row = await DB.prepare(
    `SELECT ${IMPEDIMENTOS.map((i, n) => `(${i.se}) AS i${n}`).join(", ")}`,
  )
    .bind(user.id)
    .first<Record<string, number>>();
  const pendencias = IMPEDIMENTOS.filter((_, n) => row?.[`i${n}`]).map((i) => i.texto);
  return json({ pendencias } satisfies SituacaoExclusao);
}

const ExcluirSchema = z.object({ senha: z.string().max(200).default("") });

/** Troca o @ e o e-mail da pessoa nos textos (sem pegar um @ maior que comece igual). */
function semIdentidade(texto: string, termos: string[]): string {
  return termos.reduce((t, termo) => {
    const literal = termo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return t.replace(new RegExp(`${literal}(?![\\w.]*\\w)`, "gi"), "@removida");
  }, texto);
}

/** UPDATE dos textos de uma tabela que citam a pessoa. */
async function limparTextos(
  db: D1Database,
  tabela: "auditoria" | "notifications",
  coluna: "texto" | "title" | "message",
  termos: string[],
): Promise<D1PreparedStatement> {
  const { results } = await db
    .prepare(
      `SELECT id, ${coluna} AS t FROM ${tabela}
        WHERE EXISTS (SELECT 1 FROM json_each(?) j WHERE instr(lower(${coluna}), j.value) > 0)`,
    )
    .bind(JSON.stringify(termos.map((t) => t.toLowerCase())))
    .all<{ id: string; t: string }>();
  const novos = results.map((r) => ({ id: r.id, t: semIdentidade(r.t, termos) }));
  return db
    .prepare(
      `UPDATE ${tabela} SET ${coluna} = n.t
         FROM (SELECT value ->> 'id' AS id, value ->> 't' AS t FROM json_each(?)) n
        WHERE ${tabela}.id = n.id`,
    )
    .bind(JSON.stringify(novos));
}

const LIVRE = `NOT (${IMPEDIMENTOS.map((i) => i.se).join(" OR ")})`;

/** POST /api/auth/excluir { senha }: marca o pedido. Pedir de novo não muda a data. */
export async function pedirExclusao(
  request: Request,
  env: WorkerEnv,
  { user, row }: SessaoAtual,
): Promise<void> {
  const db = env.DB;
  const id = user.id;
  const { senha } = await corpo(request, ExcluirSchema);
  if (row.password_hash) {
    if (!(await tentar(db, `senha:${id}`, LIMITES.senhaConta))) {
      throw new ErroHttp(429, "muitas tentativas. aguarde alguns minutos e tente de novo.");
    }
    if (!(await conferirSenha(senha, row.password_hash)))
      throw new ErroHttp(400, "senha incorreta.");
    await zerar(db, `senha:${id}`);
  }
  if (row.exclusao_pedida_em) return;
  const agora = agoraIso();
  await transacao(
    db,
    { sql: LIVRE, binds: [id] },
    "sua conta tem pendências. resolva antes de excluir.",
    [
      db
        .prepare(
          `UPDATE users SET exclusao_pedida_em = ? WHERE id = ? AND exclusao_pedida_em IS NULL`,
        )
        .bind(agora, id),
      auditar(db, user, "MODERACAO", "pediu a exclusão da própria conta", id),
      notificar(
        db,
        id,
        {
          comunidadeId: null,
          tipo: "MODERACAO",
          titulo: "exclusão da conta pedida",
          mensagem: `seus dados serão apagados em ${diaMes(dataExclusao(agora))}. até lá, dá para cancelar em preferências.`,
          link: "/preferencias",
        },
        user.role,
      ),
    ],
  );
}

/** Dia no fuso de Brasília: "29/01/2027". */
const diaMes = (iso: string) =>
  new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/** DELETE /api/auth/excluir: a conta fica. */
export async function cancelarExclusao({ DB }: WorkerEnv, { user, row }: SessaoAtual) {
  if (!row.exclusao_pedida_em) return;
  await DB.batch([
    DB.prepare(`UPDATE users SET exclusao_pedida_em = NULL WHERE id = ?`).bind(user.id),
    auditar(DB, user, "MODERACAO", "cancelou a exclusão da própria conta", user.id),
  ]);
}

/** Contas por execução do cron; o resto fica para o minuto seguinte. */
const LOTE_EXCLUSAO = 3;

/** Cron: apaga as contas cujo prazo acabou. Com pendência nova, espera e avisa uma vez. */
export async function excluirVencidas(env: WorkerEnv): Promise<void> {
  const db = env.DB;
  const limite = new Date(Date.now() - DIAS_EXCLUSAO * 86_400_000).toISOString();
  const vencidas = (condicao: string) =>
    db
      .prepare(
        `SELECT u.id, u.username, u.email, u.exclusao_pedida_em AS pedida FROM users u
          WHERE u.exclusao_pedida_em <= ? AND u.excluida_em IS NULL AND ${condicao}
          ORDER BY u.exclusao_pedida_em LIMIT ${LOTE_EXCLUSAO}`,
      )
      .bind(limite)
      .all<ContaVencida>();
  const livre = LIVRE.replaceAll("?1", "u.id");
  for (const conta of (await vencidas(livre)).results) {
    try {
      await apagarConta(env, conta, limite);
    } catch (e) {
      // 409: a pessoa cancelou ou surgiu uma pendência neste instante
      if (!(e instanceof ErroHttp)) console.error("exclusão da conta", conta.id, e);
    }
  }
  const chave = "'exclusao:' || u.id || ':' || u.exclusao_pedida_em";
  const presas = await vencidas(`NOT (${livre}) AND ${naoEnviado(chave)}`);
  for (const { id, pedida } of presas.results) {
    await avisarUmaVez(
      db,
      `exclusao:${id}:${pedida}`,
      notificar(db, id, {
        comunidadeId: null,
        tipo: "MODERACAO",
        titulo: "a exclusão da conta está esperando",
        mensagem: "há pendências na conta. os dados são apagados assim que elas forem resolvidas.",
        link: "/preferencias",
      }),
    );
  }
}

interface ContaVencida {
  id: string;
  username: string;
  email: string;
  pedida: string;
}

/**
 * Apaga o que identifica a pessoa. Compras, pagamentos e comprovantes continuam com a comunidade,
 * ligados a uma conta sem nome ("conta removida"). `limite`: só vale para pedidos até essa data.
 */
async function apagarConta(env: WorkerEnv, conta: ContaVencida, limite: string): Promise<void> {
  const db = env.DB;
  const id = conta.id;
  const { results: antigos } = await db
    .prepare(`SELECT de FROM username_historico WHERE user_id = ?`)
    .bind(id)
    .all<{ de: string }>();
  const termos = [...new Set([conta.username, conta.email, ...antigos.map((a) => a.de)])];
  const agora = agoraIso();
  const da = (sql: string) => db.prepare(sql).bind(id);
  const textos = await Promise.all([
    limparTextos(db, "auditoria", "texto", termos),
    limparTextos(db, "notifications", "title", termos),
    limparTextos(db, "notifications", "message", termos),
  ]);

  const resultados = await transacao(
    db,
    {
      sql: `${LIVRE} AND EXISTS (SELECT 1 FROM users
              WHERE id = ?1 AND excluida_em IS NULL AND exclusao_pedida_em <= ?2)`,
      binds: [id, limite],
    },
    "a conta não pode mais ser apagada agora.",
    [
      // Os quatro primeiros comandos devolvem as imagens a apagar do R2
      da(`DELETE FROM mensagem_imagens WHERE mensagem_id IN
            (SELECT id FROM mensagens WHERE autor_id = ?1) RETURNING r2_key`),
      // As imagens incluídas como equipe são da comunidade e ficam, sem o nome da pessoa
      da(`DELETE FROM feedbacks WHERE por_id = ?1 AND tipo <> 'EQUIPE' RETURNING r2_key`),
      da(`DELETE FROM suporte_imagens WHERE mensagem_id IN
            (SELECT id FROM suporte_mensagens WHERE conta_id = ?1) RETURNING r2_key`),
      da(`DELETE FROM anuncio_fotos WHERE anuncio_id IN
            (SELECT id FROM anuncios WHERE autor_id = ?1) RETURNING r2_key`),
      da(`DELETE FROM anuncio_interesses WHERE interessado_id = ?1`),
      da(`DELETE FROM anuncios WHERE autor_id = ?1`),
      da(`UPDATE anuncios SET oculto_por_id = NULL WHERE oculto_por_id = ?1`),
      da(`DELETE FROM suporte_mensagens WHERE conta_id = ?1`),
      da(`UPDATE mensagens SET texto = '[mensagem apagada]' WHERE autor_id = ?1`),
      // Claims ainda na fila são retirados, e o item sem fila volta a ficar disponível
      db
        .prepare(
          `UPDATE claims SET status = 'REJEITADO', motivo = 'conta excluída', decidido_em = ?2,
                  decidido_por_id = ?1 WHERE joiner_id = ?1 AND status = 'PENDENTE'`,
        )
        .bind(id, agora),
      da(`UPDATE ceg_items SET status = 'DISPONIVEL' WHERE status = 'RESERVADO'
            AND id IN (SELECT item_id FROM claims WHERE joiner_id = ?1)
            AND NOT EXISTS (SELECT 1 FROM claims k
                             WHERE k.item_id = ceg_items.id AND k.status = 'PENDENTE')`),
      da(`UPDATE claims SET joiner_nome = 'conta removida', joiner_username = '@removida',
                 joiner_telefone = NULL WHERE joiner_id = ?1`),
      da(`UPDATE claim_mensagens SET autor_username = '@removida', texto = '[mensagem apagada]'
           WHERE autor_id = ?1`),
      db
        .prepare(
          `UPDATE claim_mensagens SET texto = n.t FROM (
             SELECT value ->> 'id' AS id, value ->> 't' AS t FROM json_each(?)) n
            WHERE claim_mensagens.id = n.id`,
        )
        .bind(JSON.stringify(await avisosDeSala(db, id, termos))),
      // Pedido ainda na fila, sem pagamento: deixa de existir
      da(`DELETE FROM pedidos_mercari WHERE joiner_id = ?1 AND status = 'PENDENTE'`),
      // O CEP só pode ser nulo na retirada
      da(`UPDATE envios SET joiner_nome = 'conta removida', joiner_username = '@removida',
                 joiner_telefone = NULL, cep = CASE WHEN cep IS NULL THEN NULL ELSE '' END,
                 rua = NULL, numero = NULL, complemento = NULL, bairro = NULL, cidade = NULL,
                 estado = NULL, observacao = NULL WHERE joiner_id = ?1`),
      da(`UPDATE repasses SET observacao = NULL,
                 motivo = CASE WHEN motivo IS NOT NULL THEN '' END WHERE remetente_id = ?1`),
      da(`UPDATE cobrancas SET mensagem = '' WHERE joiner_id = ?1`),
      // O motivo tem tamanho mínimo no banco
      da(`UPDATE moderacao_solicitacoes SET motivo = '[texto removido com a conta]', resposta = NULL
           WHERE joiner_id = ?1`),
      da(`UPDATE comprovantes SET nome = 'comprovante.' ||
            CASE tipo WHEN 'application/pdf' THEN 'pdf' ELSE substr(tipo, 7) END
           WHERE joiner_id = ?1`),
      da(`UPDATE ceg_posts SET autor = '@removida' WHERE por_id = ?1`),
      ...textos,
      // As dela e os avisos de mensagem, que mostram um trecho do que ela escreveu
      da(`DELETE FROM notifications
           WHERE user_id = ?1 OR (type = 'MENSAGEM' AND instr(link_url, ?1) > 0)`),
      da(`DELETE FROM push_subscriptions WHERE user_id = ?1`),
      da(`DELETE FROM perfil_capas WHERE user_id = ?1`),
      da(`DELETE FROM tutoriais WHERE user_id = ?1`),
      da(`DELETE FROM username_historico WHERE user_id = ?1`),
      da(`DELETE FROM senha_tokens WHERE user_id = ?1`),
      da(`DELETE FROM mercari_wishlist WHERE joiner_id = ?1`),
      da(`DELETE FROM comunidade_cadastros WHERE user_id = ?1`),
      da(`DELETE FROM comunidade_pedidos WHERE joiner_id = ?1`),
      da(`DELETE FROM comunidade_joiners WHERE joiner_id = ?1`),
      da(`DELETE FROM comunidade_membros WHERE user_id = ?1`),
      db.prepare(LOGINS_DA_CONTA).bind(chaveLogin(id)),
      db
        .prepare(`DELETE FROM tentativas_login WHERE chave IN (SELECT value FROM json_each(?))`)
        .bind(
          JSON.stringify(
            [
              ...["senha", "esqueci", "comunidade", "entrada", "entrar", "dados", "interesse"],
              ...["mensagem", "claim", "pedido"],
            ].map((c) => `${c}:${id}`),
          ),
        ),
      auditar(db, { id }, "MODERACAO", "teve a conta excluída, a pedido", id),
      da(`DELETE FROM sessoes WHERE user_id = ?1`),
      db
        .prepare(
          `UPDATE users SET nome = 'conta removida', username = '@removida_' || lower(hex(randomblob(5))),
             email = 'removida-' || lower(hex(randomblob(12))) || '@invalido', email_verificado = 0,
             telefone = NULL, nascimento = NULL, avatar_url = NULL, faves = NULL, wishlist_url = NULL, perfil_privado = 1, telefone_visivel = 0, push_desligados = '[]',
             password_hash = NULL, google_sub = NULL, auth_uid = NULL, codigo_cadastro = NULL,
             whatsapp_pagamentos_em = NULL, username_trocado_em = NULL, ultima_atividade = NULL,
             role = 'JOINER', status = 'SUSPENSO', excluida_em = ?2, atualizado_em = ?2
           WHERE id = ?1`,
        )
        .bind(id, agora),
    ],
  );

  const imagens = resultados.slice(0, 4).flatMap(chavesDe);
  for (let i = 0; i < imagens.length; i += 1000) {
    // A conta já foi excluída: uma falha aqui fica no log, para apagar à mão
    await env.ARQUIVOS.delete(imagens.slice(i, i + 1000)).catch((e) =>
      console.error("exclusão: imagens que sobraram no R2", imagens.slice(i, i + 1000), e),
    );
  }
}

/** Avisos automáticos das salas que citam o @ da pessoa, já sem ele. */
async function avisosDeSala(db: D1Database, id: string, termos: string[]) {
  const { results } = await db
    .prepare(
      `SELECT m.id, m.texto AS t FROM claim_mensagens m
        WHERE m.autor_id <> ?1 AND m.ceg_id IN (SELECT ceg_id FROM claims WHERE joiner_id = ?1)
          AND EXISTS (SELECT 1 FROM json_each(?2) j WHERE instr(lower(m.texto), j.value) > 0)`,
    )
    .bind(id, JSON.stringify(termos.map((t) => t.toLowerCase())))
    .all<{ id: string; t: string }>();
  return results.map((r) => ({ id: r.id, t: semIdentidade(r.t, termos) }));
}
