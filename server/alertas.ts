/**
 * Lembretes que dependem do tempo passar (Cron Trigger): prazo de consolidação das caixas,
 * pacotes parados em "aguardando" e prazo do frete nacional. Cada um sai uma vez só: a chave em
 * `alertas_enviados` é a condição da transação. Mudar o prazo gera uma chave nova.
 */

import { notificar, notificarEquipe, transacao } from "./comum";
import { ErroHttp, agoraIso } from "./http";

/** Caixa aberta com o prazo a até N dias (ou vencido) vira alerta para a GOM. */
const DIAS_CONSOLIDACAO = 3;
/** Pacote em "aguardando" há mais que isso vira alerta para a GOM. */
const HORAS_AGUARDANDO = 24;
/** Lembrete para a joiner quando falta menos que isso para o prazo do frete. */
const HORAS_FRETE = 24;

const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Alertas por execução de cada tipo; o resto sai no minuto seguinte. */
const LOTE = 20;

export const naoEnviado = (chave: string) =>
  `NOT EXISTS (SELECT 1 FROM alertas_enviados a WHERE a.chave = ${chave})`;

export async function avisarUmaVez(
  db: D1Database,
  chave: string,
  aviso: D1PreparedStatement,
): Promise<void> {
  try {
    await transacao(db, { sql: naoEnviado("?"), binds: [chave] }, "já avisado", [
      db.prepare(`INSERT INTO alertas_enviados (chave) VALUES (?)`).bind(chave),
      aviso,
    ]);
  } catch (e) {
    // 409: outra execução avisou primeiro
    if (!(e instanceof ErroHttp)) throw e;
  }
}

async function consolidacao(db: D1Database): Promise<void> {
  // O prazo é uma data e vale até o fim do dia no Brasil
  const { results } = await db
    .prepare(
      `SELECT * FROM (
         SELECT c.id, c.nome, c.prazo, c.comunidade_id,
                julianday(c.prazo || 'T23:59:59-03:00') - julianday(?1) AS dias,
                (SELECT COUNT(*) FROM pedidos_mercari p WHERE p.ceg_id = c.id) AS pedidos
           FROM cegs c WHERE c.tipo = 'CAIXA_MERCARI' AND c.status = 'ABERTA' AND c.prazo IS NOT NULL)
        WHERE dias <= ${DIAS_CONSOLIDACAO} AND ${naoEnviado(
          "'consolidacao:' || id || ':' || prazo || CASE WHEN dias < 0 THEN ':vencido' ELSE ':proximo' END",
        )} LIMIT ${LOTE}`,
    )
    .bind(agoraIso())
    .all<{
      id: string;
      nome: string;
      prazo: string;
      comunidade_id: string;
      dias: number;
      pedidos: number;
    }>();
  for (const c of results) {
    const vencido = c.dias < 0;
    const faltam = Math.floor(c.dias);
    const [, mes, dia] = c.prazo.split("-");
    await avisarUmaVez(
      db,
      `consolidacao:${c.id}:${c.prazo}:${vencido ? "vencido" : "proximo"}`,
      notificarEquipe(db, c.comunidade_id, {
        tipo: "CONSOLIDACAO_PRAZO",
        titulo: vencido
          ? "prazo de consolidação vencido"
          : `consolidação: ${faltam === 0 ? "vence hoje" : `falta${faltam > 1 ? "m" : ""} ${faltam} dia${faltam > 1 ? "s" : ""}`}`,
        mensagem: `${c.nome} (prazo ${dia}/${mes}) ainda está aberta com ${c.pedidos} pedido${c.pedidos !== 1 ? "s" : ""}. feche a caixa ou ajuste o prazo.`,
        link: "/fila",
      }),
    );
  }
}

async function pacotesAguardando(db: D1Database): Promise<void> {
  const { results } = await db
    .prepare(
      `SELECT e.id, e.comunidade_id, u.username, v.id AS evento_id, v.nota, v.em
         FROM envios e JOIN users u ON u.id = e.joiner_id
         JOIN envio_eventos v ON v.id = (SELECT id FROM envio_eventos WHERE envio_id = e.id
              ORDER BY em DESC, rowid DESC LIMIT 1)
        WHERE e.status = 'AGUARDANDO' AND v.em <= ?
          AND ${naoEnviado("'aguardando:' || v.id")} LIMIT ${LOTE}`,
    )
    .bind(new Date(Date.now() - HORAS_AGUARDANDO * HORA).toISOString())
    .all<{
      id: string;
      comunidade_id: string;
      username: string;
      evento_id: string;
      nota: string | null;
      em: string;
    }>();
  for (const e of results) {
    const dias = Math.max(1, Math.floor((Date.now() - Date.parse(e.em)) / DIA));
    await avisarUmaVez(
      db,
      `aguardando:${e.evento_id}`,
      notificarEquipe(db, e.comunidade_id, {
        tipo: "PACOTE_AGUARDANDO",
        titulo: `pacote aguardando há ${dias} dia${dias > 1 ? "s" : ""}`,
        mensagem: `o envio de ${e.username} está parado em “aguardando”: ${e.nota ?? "sem motivo"}.`,
        link: "/envios",
      }),
    );
  }
}

async function prazoDoFrete(db: D1Database): Promise<void> {
  const agora = agoraIso();
  const { results } = await db
    .prepare(
      `SELECT e.id, e.joiner_id, e.comunidade_id, e.prazo_pagamento, e.prazo_pagamento < ?1 AS vencido
         FROM envios e
        WHERE e.status = 'COTACAO_ENVIADA' AND e.prazo_pagamento <= ?2
          AND NOT EXISTS (SELECT 1 FROM comprovantes k WHERE k.contexto = 'ENVIO' AND k.ref_id = e.id)
          AND ${naoEnviado(
            "'frete:' || e.id || ':' || e.prazo_pagamento || CASE WHEN e.prazo_pagamento < ?1 THEN ':vencido' ELSE ':proximo' END",
          )} LIMIT ${LOTE}`,
    )
    .bind(agora, new Date(Date.now() + HORAS_FRETE * HORA).toISOString())
    .all<{
      id: string;
      joiner_id: string;
      comunidade_id: string;
      prazo_pagamento: string;
      vencido: number;
    }>();
  for (const e of results) {
    await avisarUmaVez(
      db,
      `frete:${e.id}:${e.prazo_pagamento}:${e.vencido ? "vencido" : "proximo"}`,
      notificar(db, e.joiner_id, {
        comunidadeId: e.comunidade_id,
        tipo: "PRAZO_PAGAMENTO",
        titulo: e.vencido ? "prazo do frete vencido" : "o prazo do frete vence em breve",
        mensagem: `pague o frete que você escolheu e anexe o comprovante em envios${e.vencido ? " ou fale com a equipe" : ""}.`,
        link: "/envios",
      }),
    );
  }
}

export async function enviarAlertas(db: D1Database): Promise<void> {
  // Um lembrete com erro não impede os outros
  for (const alerta of [consolidacao, pacotesAguardando, prazoDoFrete]) {
    try {
      await alerta(db);
    } catch (e) {
      console.error(`alerta ${alerta.name}`, e);
    }
  }
}
