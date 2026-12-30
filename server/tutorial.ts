/**
 * PUT /api/auth/tutorial { role, vistos, passo? }: guarda o que a própria conta já viu.
 *
 * `vistos` soma ao que já estava gravado; sem `passo`, o ponto de parada continua o mesmo.
 */

import { z } from "zod";
import { TUTORIAL } from "../src/app/lib/tutorial";
import type { SessaoAtual } from "./auth/sessao";
import { ErroHttp, agoraIso, corpo, json, type WorkerEnv } from "./http";

const TutorialSchema = z.object({
  role: z.enum(["ADMIN", "GOM", "JOINER"]),
  vistos: z.array(z.string().max(40)).max(20),
  passo: z.string().max(40).nullable().optional(),
});

export async function salvarTutorial(request: Request, { DB }: WorkerEnv, sessao: SessaoAtual) {
  if (sessao.needsOnboarding) throw new ErroHttp(403, "conclua o seu cadastro primeiro.");
  const { role, vistos, passo } = await corpo(request, TutorialSchema);
  // A tela aberta pode ser de antes de uma troca de role
  if (role !== sessao.user.role) throw new ErroHttp(409, "seu papel mudou. recarregue a página.");
  const assuntos = TUTORIAL[role];
  if (
    vistos.some((v) => !assuntos.some((a) => a.id === v)) ||
    (passo && !assuntos.some((a) => a.passos.some((p) => p.id === passo)))
  ) {
    throw new ErroHttp(400, "passo do tutorial desconhecido.");
  }
  await DB.prepare(
    `INSERT INTO tutoriais (user_id, role, vistos, passo, em) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (user_id, role) DO UPDATE SET
       vistos = (SELECT json_group_array(value) FROM (
                   SELECT value FROM json_each(tutoriais.vistos)
                   UNION SELECT value FROM json_each(excluded.vistos))),
       passo = CASE WHEN ?6 THEN excluded.passo ELSE tutoriais.passo END,
       em = excluded.em`,
  )
    .bind(
      sessao.user.id,
      role,
      JSON.stringify([...new Set(vistos)]),
      passo ?? null,
      agoraIso(),
      passo === undefined ? 0 : 1,
    )
    .run();
  return json({ ok: true });
}
