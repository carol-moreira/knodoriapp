/** Logo da comunidade: aparece no topo do app e nas notificações dela. */

import { comArquivos, servirArquivo } from "./comprovantes";
import { auditar, novoId, transacao, urlDaLogo } from "./comum";
import { comunidadeDaDona } from "./comunidade";
import { ErroHttp, agoraIso, json, naoEncontrado, type WorkerEnv } from "./http";
import { apagarFotos, lerImagens } from "./imagem";
import { rota, type Ctx } from "./rotas";

/** Grava a logo (ou tira, com `chave` null) e apaga do R2 a que saiu. */
async function trocar({ db, env, user }: Ctx, chave: string | null) {
  const id = comunidadeDaDona(user);
  const atual = await db
    .prepare(`SELECT logo_key FROM comunidades WHERE id = ?`)
    .bind(id)
    .first<{ logo_key: string | null }>();
  if (!atual) throw naoEncontrado();
  await transacao(
    db,
    {
      sql: `EXISTS (SELECT 1 FROM comunidades WHERE id = ? AND logo_key IS ?)`,
      binds: [id, atual.logo_key],
    },
    "a logo mudou enquanto você editava. confira e tente de novo.",
    [
      db
        .prepare(
          `UPDATE comunidades SET logo_key = ?, atualizado_por_id = ?, atualizado_em = ? WHERE id = ?`,
        )
        .bind(chave, user.id, agoraIso(), id),
      auditar(db, user, "COMUNIDADE", `${chave ? "definiu" : "tirou"} a logo da comunidade`, id),
    ],
  );
  if (atual.logo_key) await apagarFotos(env, [atual.logo_key]);
  return json({ logoUrl: urlDaLogo(chave) ?? null });
}

/** POST /api/comunidade/logo (multipart, uma imagem): define ou troca. */
async function enviar(ctx: Ctx) {
  comunidadeDaDona(ctx.user);
  const { arquivos } = await lerImagens(ctx.request, 1);
  if (!arquivos[0]) throw new ErroHttp(400, "escolha uma imagem.");
  const chave = `logos/${novoId("log")}`;
  return comArquivos(ctx.env, [{ chave, arquivo: arquivos[0] }], () => trocar(ctx, chave));
}

/**
 * GET /api/logos/:id, sem sessão: quem busca o ícone do push é o navegador, às vezes com outra conta
 * aberta ou nenhuma. O id é aleatório e muda a cada troca, então a imagem pode ficar em cache.
 * Devolve null se o caminho não é de uma logo.
 */
export async function abrirLogo(
  request: Request,
  env: WorkerEnv,
  url: URL,
): Promise<Response | null> {
  const id = /^\/api\/logos\/(log_[\w-]+)$/.exec(url.pathname)?.[1];
  if (!id || request.method !== "GET") return null;
  const resposta = await servirArquivo(env, `logos/${id}`, { nome: "logo" });
  resposta.headers.set("cache-control", "public, max-age=604800, immutable");
  return resposta;
}

export const rotasLogos = [
  rota("POST", "/api/comunidade/logo", ["GOM"], enviar),
  rota("DELETE", "/api/comunidade/logo", ["GOM"], (ctx) => trocar(ctx, null)),
];
