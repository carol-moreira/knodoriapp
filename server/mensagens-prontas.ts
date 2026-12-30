/** Mensagens prontas da comunidade: leitura, edição e montagem dos avisos para joiners. */

import { z } from "zod";
import type { AuthUser } from "../src/app/lib/auth";
import {
  MENSAGEM_MAX,
  MODELOS,
  ehChave,
  preencher,
  variaveisDesconhecidas,
  type ChaveMensagem,
  type MensagemPersonalizada,
  type ValoresDe,
} from "../src/app/lib/mensagens-prontas";
import { auditar, autoria } from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { comunidadeDaSessao, rota, type Ctx } from "./rotas";

export type Montar = <C extends ChaveMensagem>(chave: C, valores: ValoresDe<C>) => string;

/** Lê os textos da comunidade da sessão (uma consulta) e devolve a função que monta os avisos. */
export async function mensagensDaEquipe(db: D1Database, user: AuthUser): Promise<Montar> {
  const { results } = await db
    .prepare(`SELECT chave, texto FROM mensagens_prontas WHERE comunidade_id = ?`)
    .bind(comunidadeDaSessao(user))
    .all<{ chave: string; texto: string }>();
  const textos = new Map(results.map((r) => [r.chave, r.texto]));
  const comuns = { comunidade: user.comunidadeNome ?? "a comunidade", equipe: user.username };
  return (chave, valores) =>
    preencher(textos.get(chave) ?? MODELOS[chave].padrao, { ...comuns, ...valores });
}

async function listar({ db, user }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT m.chave, m.texto, m.atualizado_por_id, m.atualizado_em, u.nome, u.username
         FROM mensagens_prontas m LEFT JOIN users u ON u.id = m.atualizado_por_id
        WHERE m.comunidade_id = ?`,
    )
    .bind(comunidadeDaSessao(user))
    .all<{
      chave: string;
      texto: string;
      atualizado_por_id: string | null;
      atualizado_em: string;
      nome: string | null;
      username: string | null;
    }>();
  return json(
    results.flatMap((r): MensagemPersonalizada[] =>
      ehChave(r.chave)
        ? [
            {
              chave: r.chave,
              texto: r.texto,
              por: autoria(r.atualizado_por_id, r.nome, r.username, r.atualizado_em),
            },
          ]
        : [],
    ),
  );
}

const chaveDaRota = ({ params }: Ctx): ChaveMensagem => {
  const chave = params["chave"];
  if (!ehChave(chave)) throw naoEncontrado();
  return chave;
};

const TextoSchema = z.object({
  texto: z
    .string()
    .trim()
    .min(1, "escreva a mensagem.")
    .max(MENSAGEM_MAX, `a mensagem pode ter até ${MENSAGEM_MAX} caracteres.`),
});

async function salvar(ctx: Ctx) {
  const { db, user, request } = ctx;
  const chave = chaveDaRota(ctx);
  const comunidadeId = comunidadeDaSessao(user);
  const { texto } = await corpo(request, TextoSchema);
  const erradas = variaveisDesconhecidas(chave, texto);
  if (erradas.length > 0) {
    throw new ErroHttp(
      400,
      `esta mensagem não tem ${erradas.join(", ")}. use os botões de variável.`,
    );
  }
  await db.batch([
    db
      .prepare(
        `INSERT INTO mensagens_prontas (comunidade_id, chave, texto, atualizado_por_id, atualizado_em)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (comunidade_id, chave) DO UPDATE SET texto = ?3, atualizado_por_id = ?4,
           atualizado_em = ?5`,
      )
      .bind(comunidadeId, chave, texto, user.id, agoraIso()),
    auditar(db, user, "COMUNIDADE", `editou a mensagem “${MODELOS[chave].titulo}”`, chave),
  ]);
  return json({ ok: true });
}

/** Volta para o texto padrão do app. */
async function restaurar(ctx: Ctx) {
  const { db, user } = ctx;
  const chave = chaveDaRota(ctx);
  await db.batch([
    db
      .prepare(`DELETE FROM mensagens_prontas WHERE comunidade_id = ? AND chave = ?`)
      .bind(comunidadeDaSessao(user), chave),
    auditar(db, user, "COMUNIDADE", `restaurou a mensagem “${MODELOS[chave].titulo}”`, chave),
  ]);
  return json({ ok: true });
}

export const rotasMensagensProntas = [
  rota("GET", "/api/comunidade/mensagens", ["GOM"], listar),
  rota("PUT", "/api/comunidade/mensagens/:chave", ["GOM"], salvar),
  rota("DELETE", "/api/comunidade/mensagens/:chave", ["GOM"], restaurar),
];
