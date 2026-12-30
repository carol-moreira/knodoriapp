/**
 * Notificações push. A tabela `notifications` é a fila: toda notificação criada no banco (por
 * qualquer rota ou lembrete) nasce com `push_em` nulo, e `enviarPushes` manda aos aparelhos
 * inscritos depois da resposta de cada escrita e no Cron Trigger. Cada uma é tentada uma vez.
 */

import { z } from "zod";
import type { UserRole } from "../src/app/lib/auth";
import { novoId, urlDaLogo } from "./comum";
import { ErroHttp, agoraIso, corpo, json, type WorkerEnv } from "./http";
import { TODAS, rota, type Ctx } from "./rotas";
import { assinarVapid, criptografar, type Inscricao, type Vapid } from "./webpush";

/** Notificações por lote. Baixo por causa do limite de chamadas externas por execução. */
const LOTE = 20;
/** Aviso mais velho que isso não interessa mais como push (continua na central). */
const VALIDADE_MS = 6 * 3_600_000;
const MAX_APARELHOS = 10;

/** Serviços de push dos navegadores: o servidor nunca chama outro endereço enviado pelo cliente. */
const SERVICOS = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)notify\.windows\.com$/,
];
export function endpointPermitido(s: string): boolean {
  try {
    const u = new URL(s);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      SERVICOS.some((r) => r.test(u.hostname))
    );
  } catch {
    return false;
  }
}

const vapidDe = (env: WorkerEnv): Vapid | null =>
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT
    ? {
        publica: env.VAPID_PUBLIC_KEY,
        privada: env.VAPID_PRIVATE_KEY,
        contato: env.VAPID_SUBJECT,
      }
    : null;

/** `conta`: o @ de quem recebe, quando o mesmo aparelho recebe avisos de mais de uma conta. */
type Aparelho = Inscricao & { id: string; user_id: string; conta: string | null };

interface Pendente {
  id: string;
  user_id: string;
  title: string;
  message: string;
  link_url: string | null;
  role: UserRole;
  comunidade_id: string | null;
  /** Chave da logo da comunidade, para o ícone do aviso. */
  logo_key?: string | null;
}

/** Envia um lote; devolve true se talvez ainda haja mais. */
async function lote(db: D1Database, vapid: Vapid): Promise<boolean> {
  const agora = agoraIso();
  // Tira da fila o que não tem para onde ir (sem aparelho inscrito ou velho demais)
  await db
    .prepare(
      `UPDATE notifications SET push_em = ?1 WHERE push_em IS NULL AND (created_at < ?2
          OR user_id IS NULL OR user_id NOT IN (SELECT user_id FROM push_subscriptions))`,
    )
    .bind(agora, new Date(Date.now() - VALIDADE_MS).toISOString())
    .run();
  // Reserva antes de enviar: duas execuções simultâneas não mandam a mesma
  const { results } = await db
    .prepare(
      `UPDATE notifications SET push_em = ?1 WHERE push_em IS NULL AND id IN
         (SELECT id FROM notifications WHERE push_em IS NULL ORDER BY created_at LIMIT ${LOTE})
       RETURNING id, user_id, role, title, message, link_url, comunidade_id,
         (SELECT logo_key FROM comunidades c WHERE c.id = notifications.comunidade_id) AS logo_key`,
    )
    .bind(agora)
    .all<Pendente>();
  if (results.length === 0) return false;

  const { results: aparelhos } = await db
    .prepare(
      `SELECT p.id, p.user_id, p.endpoint, p.p256dh, p.auth,
              CASE WHEN EXISTS (SELECT 1 FROM push_subscriptions o
                    WHERE o.endpoint = p.endpoint AND o.user_id <> p.user_id)
                THEN u.username END AS conta
         FROM push_subscriptions p
         JOIN sessoes s ON s.id = p.sessao_id AND s.expira_em > ?1
         JOIN users u ON u.id = p.user_id AND u.status = 'ATIVO'
        WHERE p.user_id IN (SELECT value FROM json_each(?2))`,
    )
    .bind(agora, JSON.stringify([...new Set(results.map((r) => r.user_id))]))
    .all<Aparelho>();

  const mortos: string[] = [];
  await Promise.all(
    results.flatMap((n) =>
      aparelhos
        .filter((a) => a.user_id === n.user_id)
        .map(async (a) => {
          try {
            const r = await enviarUm(vapid, a, n);
            // Inscrição cancelada no navegador
            if (r === 404 || r === 410) mortos.push(a.id);
            else if (r >= 400) console.error("push recusado", r, new URL(a.endpoint).hostname);
          } catch (e) {
            console.error("falha no push", e);
          }
        }),
    ),
  );
  if (mortos.length) {
    await db
      .prepare(`DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(mortos))
      .run();
  }
  return results.length === LOTE;
}

const cortar = (s: string, n: number) =>
  [...s].length > n ? `${[...s].slice(0, n).join("")}…` : s;

export async function enviarUm(
  vapid: Vapid,
  a: Inscricao & { conta?: string | null },
  n: Pendente,
): Promise<number> {
  if (!endpointPermitido(a.endpoint)) return 410;
  const r = await fetch(a.endpoint, {
    method: "POST",
    headers: {
      authorization: await assinarVapid(vapid, a.endpoint),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: String(VALIDADE_MS / 1000),
      urgency: "high",
    },
    body: await criptografar(
      a,
      JSON.stringify({
        id: n.id,
        titulo: cortar(n.title, 120),
        mensagem: (a.conta ? `${a.conta} · ` : "") + cortar(n.message, 300),
        ...(n.logo_key ? { icone: urlDaLogo(n.logo_key) } : {}),
        // O aviso pode ser de outra conta ou comunidade: /abrir troca antes de mostrar a tela
        link: `/abrir?${new URLSearchParams({
          conta: n.user_id,
          ...(n.comunidade_id
            ? {
                comunidade: n.comunidade_id,
                como: n.role === "JOINER" ? "JOINER" : "EQUIPE",
              }
            : {}),
          link: n.link_url ?? "/inicio",
        })}`,
      }),
    ),
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  await r.body?.cancel();
  return r.status;
}

export async function enviarPushes(env: WorkerEnv, lotes = 1): Promise<void> {
  const vapid = vapidDe(env);
  if (!vapid) return;
  for (let i = 0; i < lotes && (await lote(env.DB, vapid)); i++);
}

// ── Rotas ───────────────────────────────────────────────────────────────────

const chave = async ({ env }: Ctx) => json({ chave: vapidDe(env)?.publica ?? null });

const b64url = (bytes: number) =>
  z
    .string()
    .regex(/^[A-Za-z0-9_-]+=*$/)
    .refine((s) => Math.floor((s.replace(/=+$/, "").length * 3) / 4) === bytes, "chave inválida.");
const InscricaoSchema = z.object({
  endpoint: z.string().max(1000).refine(endpointPermitido, "este navegador não é compatível."),
  p256dh: b64url(65),
  auth: b64url(16),
});

/** Liga o aparelho à sessão atual. Cada conta conectada nele tem a própria inscrição. */
async function inscrever({ db, user, sessao, request }: Ctx) {
  const d = await corpo(request, InscricaoSchema);
  const { meta } = await db
    .prepare(
      `INSERT INTO push_subscriptions (id, user_id, sessao_id, endpoint, p256dh, auth, user_agent)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7
        WHERE (SELECT COUNT(*) FROM push_subscriptions WHERE user_id = ?2 AND endpoint <> ?4)
              < ${MAX_APARELHOS}
       ON CONFLICT (endpoint, user_id) DO UPDATE SET sessao_id = ?3, p256dh = ?5, auth = ?6`,
    )
    .bind(
      novoId("psh"),
      user.id,
      sessao.sessaoId,
      d.endpoint,
      d.p256dh,
      d.auth,
      (request.headers.get("user-agent") ?? "").slice(0, 300),
    )
    .run();
  if (!meta.changes) throw new ErroHttp(409, "você já ativou o push em aparelhos demais.");
  return json({ ok: true }, 201);
}

const CancelarSchema = z.object({ endpoint: z.string().max(1000) });

async function cancelar({ db, user, request }: Ctx) {
  const { endpoint } = await corpo(request, CancelarSchema);
  await db
    .prepare(`DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?`)
    .bind(endpoint, user.id)
    .run();
  return json({ ok: true });
}

export const rotasPush = [
  rota("GET", "/api/push/chave", TODAS, chave),
  rota("POST", "/api/push/inscricao", TODAS, inscrever),
  rota("POST", "/api/push/cancelar", TODAS, cancelar),
];
