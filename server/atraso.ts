/** Taxa de atraso: a regra da comunidade e o que ficou valendo em cada pagamento. O cálculo é da vw_atrasos. */

import { z } from "zod";
import {
  BASES_ATRASO,
  PRAZO_MAX,
  diaBrasilia,
  regraAtraso,
  type BaseAtraso,
  type TaxaAtraso,
} from "../src/app/lib/atraso";
import { auditar, autoria, centavos } from "./comum";
import { agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

export async function taxaDeAtraso(
  db: D1Database,
  comunidadeId: string | null,
): Promise<TaxaAtraso | null> {
  const r = await db
    .prepare(
      `SELECT k.*, u.nome, u.username FROM config_atraso k
         LEFT JOIN users u ON u.id = k.atualizado_por_id WHERE k.comunidade_id = ?`,
    )
    .bind(comunidadeId)
    .first<{
      valor_cents: number;
      base: BaseAtraso;
      prazo_dias: number;
      atualizado_por_id: string | null;
      atualizado_em: string;
      nome: string | null;
      username: string | null;
    }>();
  return (
    r && {
      valor: r.valor_cents / 100,
      base: r.base,
      prazoDias: r.prazo_dias,
      por: autoria(r.atualizado_por_id, r.nome, r.username, r.atualizado_em),
    }
  );
}

const ver = async ({ db, user }: Ctx) => json(await taxaDeAtraso(db, comunidadeDaSessao(user)));

const Schema = z.object({
  valor: z.number().min(0.01, "informe o valor da taxa.").max(10_000),
  base: z.enum(BASES_ATRASO),
  prazoDias: z.number().int().min(1, "o prazo é de pelo menos 1 dia.").max(PRAZO_MAX),
});

/** `desde` só muda ao ligar: ajustar o valor não recomeça a contagem de ninguém. */
async function salvar({ db, user, request }: Ctx) {
  const id = comunidadeDaSessao(user);
  const d = await corpo(request, Schema);
  await db.batch([
    db
      .prepare(
        `INSERT INTO config_atraso (comunidade_id, valor_cents, base, prazo_dias, desde,
                                        atualizado_por_id, atualizado_em)
             VALUES (?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT (comunidade_id) DO UPDATE SET valor_cents = ?2, base = ?3, prazo_dias = ?4,
               atualizado_por_id = ?6, atualizado_em = ?7`,
      )
      .bind(id, centavos(d.valor), d.base, d.prazoDias, diaBrasilia(), user.id, agoraIso()),
    auditar(db, user, "TAXAS", `definiu a taxa de atraso: ${regraAtraso(d)}`, id),
  ]);
  return json({ ok: true });
}

async function desligar({ db, user }: Ctx) {
  const id = comunidadeDaSessao(user);
  await db.batch([
    db.prepare(`DELETE FROM config_atraso WHERE comunidade_id = ?`).bind(id),
    auditar(db, user, "TAXAS", "desligou a taxa de atraso", id),
  ]);
  return json({ ok: true });
}

/**
 * Fixa a taxa de atraso junto com o comprovante: daí em diante ela não aumenta. Vai antes do INSERT do
 * comprovante, porque quem já enviou um sai da conta.
 */
export const fixarAtraso = (
  db: D1Database,
  p: { joinerId: string; contexto: string; refs: string[]; porId: string },
): D1PreparedStatement =>
  db
    .prepare(
      `INSERT INTO multas_atraso (id, comunidade_id, joiner_id, contexto, ref_id, grupo, ate,
                                  valor_cents, em, por_id)
       SELECT 'mul_' || lower(hex(randomblob(16))), comunidade_id, joiner_id, contexto, ref_id, grupo,
              hoje, valor_cents, ?1, ?2
         FROM vw_atrasos WHERE joiner_id = ?3 AND contexto = ?4
          AND ref_id IN (SELECT value FROM json_each(?5))`,
    )
    .bind(agoraIso(), p.porId, p.joinerId, p.contexto, JSON.stringify(p.refs));

const DispensarSchema = z.object({
  joinerId: z.string().max(100),
  /** `atraso:<contexto>:<registro>`, o id em vw_debitos. */
  debitoId: z.string().startsWith("atraso:").max(150),
});

/** A equipe perdoa a taxa. Na cobrança por dia, a contagem recomeça amanhã se nada for pago. */
async function dispensar({ db, user, request }: Ctx) {
  const comunidadeId = comunidadeDaSessao(user);
  const { joinerId, debitoId } = await corpo(request, DispensarSchema);
  const debito = await db
    .prepare(
      `SELECT d.descricao, u.username FROM vw_debitos d JOIN users u ON u.id = d.joiner_id
        WHERE d.id = ? AND d.joiner_id = ? AND d.comunidade_id = ?`,
    )
    .bind(debitoId, joinerId, comunidadeId)
    .first<{ descricao: string; username: string }>();
  if (!debito) throw naoEncontrado();
  const [, contexto, ...resto] = debitoId.split(":");
  const ref = resto.join(":");
  await db.batch([
    fixarAtraso(db, { joinerId, contexto, refs: [ref], porId: user.id }),
    db
      .prepare(
        `UPDATE multas_atraso SET valor_cents = 0, por_id = ?
          WHERE joiner_id = ? AND contexto = ? AND ref_id = ? AND comunidade_id = ?`,
      )
      .bind(user.id, joinerId, contexto, ref, comunidadeId),
    auditar(db, user, "PAGAMENTO", `dispensou ${debito.username}: ${debito.descricao}`, ref),
  ]);
  return json({ ok: true });
}

export const rotasAtraso = [
  rota("GET", "/api/comunidade/atraso", ["GOM"], ver),
  rota("PUT", "/api/comunidade/atraso", ["GOM"], salvar),
  rota("DELETE", "/api/comunidade/atraso", ["GOM"], desligar),
  rota("POST", "/api/atrasos/dispensar", ["GOM"], dispensar),
];
