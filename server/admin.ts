/** Administração da plataforma: usuários, métricas, sistema e chaves. Só role ADMIN. */

import { z } from "zod";
import type { ChaveApi, DbStatus, GlobalUser, PontoMetrica } from "../src/app/lib/admin-types";
import { conferirSenha } from "./auth/cripto";
import { LIMITES, tentar, zerar } from "./auth/limite";
import { auditar, avatarSql, novoId } from "./comum";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { rota, type Ctx } from "./rotas";

const SELECT_USUARIO = `SELECT u.id, u.username, u.nome, u.email, u.role, u.status,
    ${avatarSql("u")} AS avatarUrl, u.criado_em AS cadastro,
    COALESCE(u.ultima_atividade, u.criado_em) AS ultimaAtividade,
    (SELECT COUNT(*) FROM comunidade_membros m JOIN cegs c ON c.comunidade_id = m.comunidade_id
      WHERE m.user_id = u.id AND u.role = 'GOM' AND c.status <> 'FINALIZADA') AS totalCegs
  FROM users u`;

async function listarUsuarios({ db }: Ctx) {
  // Quem ainda não escolheu o @ aparece sem o provisório
  const { results } = await db
    .prepare(`${SELECT_USUARIO} WHERE u.onboarding_ok = 1 ORDER BY u.criado_em DESC, u.id`)
    .all<GlobalUser>();
  return json(results);
}

const buscarUsuario = async (db: D1Database, id: string) => {
  const row = await db
    .prepare(`${SELECT_USUARIO} WHERE u.id = ? AND u.onboarding_ok = 1`)
    .bind(id)
    .first<GlobalUser>();
  if (!row) throw naoEncontrado();
  return row;
};

/** Alvo de uma ação sensível: nunca a própria conta nem a de outro admin. */
async function alvoEditavel({ db, user, params }: Ctx): Promise<GlobalUser> {
  const alvo = await buscarUsuario(db, params["id"]);
  if (alvo.id === user.id) throw new ErroHttp(403, "você não pode alterar a própria conta aqui.");
  if (alvo.role === "ADMIN") throw new ErroHttp(403, "contas de admin não são alteradas por aqui.");
  return alvo;
}

const EditarSchema = z.object({
  nome: z.string().trim().min(1, "informe o nome.").max(80, "nome longo demais."),
  email: z.string().trim().toLowerCase().max(254).email("e-mail inválido."),
});

async function editarUsuario(ctx: Ctx) {
  const { db, user, request, params } = ctx;
  const { nome, email } = await corpo(request, EditarSchema);
  const alvo = await buscarUsuario(db, params["id"]);
  if (alvo.role === "ADMIN" && alvo.id !== user.id) {
    throw new ErroHttp(403, "contas de admin não são alteradas por aqui.");
  }
  try {
    await db.batch([
      // Um e-mail novo ainda não foi comprovado: volta a ser "não verificado"
      db
        .prepare(
          `UPDATE users SET nome = ?1, atualizado_em = ?3, email = ?2,
             email_verificado = CASE WHEN email = ?2 THEN email_verificado ELSE 0 END
           WHERE id = ?4`,
        )
        .bind(nome, email, agoraIso(), alvo.id),
      auditar(db, user, "MODERACAO", `editou o cadastro de ${alvo.username}`, alvo.id),
    ]);
  } catch (e) {
    if (e instanceof Error && e.message.includes("UNIQUE")) {
      throw new ErroHttp(409, "este e-mail já é de outra conta.");
    }
    throw e;
  }
  return json(await buscarUsuario(db, alvo.id));
}

const StatusSchema = z.object({ status: z.enum(["ATIVO", "SUSPENSO"]) });

async function alterarStatus(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { status } = await corpo(request, StatusSchema);
  const alvo = await alvoEditavel(ctx);
  await db.batch([
    db
      .prepare(`UPDATE users SET status = ?, atualizado_em = ? WHERE id = ? AND role <> 'ADMIN'`)
      .bind(status, agoraIso(), alvo.id),
    ...(status === "SUSPENSO"
      ? [db.prepare(`DELETE FROM sessoes WHERE user_id = ?`).bind(alvo.id)]
      : []),
    auditar(
      db,
      user,
      "MODERACAO",
      `${status === "SUSPENSO" ? "suspendeu" : "reativou"} ${alvo.username}`,
      alvo.id,
    ),
  ]);
  return json(await buscarUsuario(db, alvo.id));
}

const RoleSchema = z.object({
  role: z.enum(["ADMIN", "GOM", "JOINER"]),
  senha: z.string().min(1, "digite sua senha de administrador.").max(200),
});

/**
 * Troca de role, com a senha da própria admin.
 *   → GOM: precisa de uma comunidade; quem não tem ganha uma nova, como dona.
 *   GOM →: a admin de comunidade sai da equipe; a dona mantém a comunidade (volta se for GOM).
 */
async function alterarRole(ctx: Ctx) {
  const { db, user, sessao, request } = ctx;
  const { role, senha } = await corpo(request, RoleSchema);

  const chave = `senha:${user.id}`;
  if (!(await tentar(db, chave, LIMITES.senhaConta))) {
    throw new ErroHttp(429, "muitas tentativas. aguarde alguns minutos e tente de novo.");
  }
  const hash = sessao.row.password_hash;
  if (!hash || !(await conferirSenha(senha, hash))) throw new ErroHttp(400, "senha incorreta.");
  await zerar(db, chave);

  const alvo = await alvoEditavel(ctx);
  if (alvo.role === role) return json(alvo);

  const comandos = [
    db
      .prepare(`UPDATE users SET role = ?, atualizado_em = ? WHERE id = ? AND role = ?`)
      .bind(role, agoraIso(), alvo.id, alvo.role),
    auditar(db, user, "MODERACAO", `mudou ${alvo.username} de ${alvo.role} para ${role}`, alvo.id),
  ];
  if (role === "GOM") {
    const semEquipe = `NOT EXISTS (SELECT 1 FROM comunidade_membros WHERE user_id = ?1)`;
    const com = novoId("com");
    comandos.push(
      db
        .prepare(
          `INSERT INTO comunidades (id, nome, gom_id)
           SELECT ?2, ?3, ?1 WHERE ${semEquipe}
             AND NOT EXISTS (SELECT 1 FROM comunidades WHERE gom_id = ?1)`,
        )
        .bind(alvo.id, com, `comunidade de ${alvo.nome}`),
      // Um convite pendente para o mesmo e-mail daria duas equipes à mesma pessoa
      db
        .prepare(
          `DELETE FROM comunidade_membros WHERE email = ?2 AND user_id IS NULL AND ${semEquipe}`,
        )
        .bind(alvo.id, alvo.email),
      db
        .prepare(
          `INSERT INTO comunidade_membros
             (id, comunidade_id, user_id, email, nome, username, papel, status, adicionado_por_id)
           SELECT ?1, c.id, ?1, ?2, ?3, ?4, 'DONA', 'ATIVO', ?5 FROM comunidades c
            WHERE c.gom_id = ?1 AND ${semEquipe}`,
        )
        .bind(alvo.id, alvo.email, alvo.nome, alvo.username, user.id),
    );
  } else {
    comandos.push(
      db
        .prepare(`DELETE FROM comunidade_membros WHERE user_id = ? AND papel = 'ADMIN'`)
        .bind(alvo.id),
    );
  }
  await db.batch(comandos);
  return json(await buscarUsuario(db, alvo.id));
}

/** CEGs ligadas a uma pessoa: GOM → as da comunidade; joiner → as que têm itens dela. */
async function cegsDoUsuario({ db, params }: Ctx) {
  const alvo = await buscarUsuario(db, params["id"]);
  const { results } = await db
    .prepare(
      alvo.role === "GOM"
        ? `SELECT c.id, c.nome, c.status FROM cegs c
             JOIN comunidade_membros m ON m.comunidade_id = c.comunidade_id
            WHERE m.user_id = ? ORDER BY c.criado_em DESC`
        : `SELECT c.id, c.nome, c.status FROM cegs c
            WHERE c.id IN (SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?)
            ORDER BY c.criado_em DESC`,
    )
    .bind(alvo.id)
    .all();
  return json(results);
}

/** Últimos 6 meses com movimento, dos pedidos mercari e dos claims confirmados. Mês em Brasília. */
async function metricas({ db }: Ctx) {
  const { results } = await db
    .prepare(
      `WITH mov AS (
         SELECT substr(datetime(data_solicitacao, '-3 hours'), 1, 7) AS mes,
                status NOT IN ('PENDENTE','AGUARDANDO_PAGAMENTO') AS pago, valor_brl_cents AS valor
           FROM pedidos_mercari
         UNION ALL
         SELECT substr(datetime(c.criado_em, '-3 hours'), 1, 7), i.pagamento = 'PAGO', i.valor_cents
           FROM claims c JOIN ceg_items i ON i.claim_id = c.id
       )
       SELECT mes, SUM(CASE WHEN pago THEN valor ELSE 0 END) / 100.0 AS faturamento,
              SUM(CASE WHEN pago THEN 1 ELSE 0 END) AS vendas, COUNT(*) AS solicitacoes
         FROM mov WHERE mes IS NOT NULL GROUP BY mes ORDER BY mes DESC LIMIT 6`,
    )
    .all<PontoMetrica>();
  return json(results.reverse());
}

async function sistema({ db }: Ctx) {
  const inicio = Date.now();
  // Tabela do próprio wrangler: que migrações este banco já recebeu
  const migracao = await db
    .prepare(`SELECT name, applied_at FROM d1_migrations ORDER BY id DESC LIMIT 1`)
    .first<{ name: string; applied_at: string }>()
    .catch(() => null);
  const status: DbStatus = {
    latenciaMs: Date.now() - inicio,
    versaoMigracao: migracao?.name.replace(/\.sql$/, "") ?? null,
    ultimaMigracao: migracao ? `${migracao.applied_at.replace(" ", "T")}Z` : null,
  };
  const { results } = await db
    .prepare(
      `SELECT id, label, key_prefix AS prefixo, ultimo_uso AS ultimoUso FROM api_keys ORDER BY label`,
    )
    .all<ChaveApi>();
  const cegsAtivas = await db
    .prepare(`SELECT COUNT(*) AS n FROM cegs WHERE status <> 'FINALIZADA'`)
    .first<number>("n");
  return json({ banco: status, chaves: results, cegsAtivas });
}

const ADMIN = ["ADMIN"] as const;

export const rotasAdmin = [
  rota("GET", "/api/admin/usuarios", ADMIN, listarUsuarios),
  rota("PATCH", "/api/admin/usuarios/:id", ADMIN, editarUsuario),
  rota("POST", "/api/admin/usuarios/:id/status", ADMIN, alterarStatus),
  rota("POST", "/api/admin/usuarios/:id/role", ADMIN, alterarRole),
  rota("GET", "/api/admin/usuarios/:id/cegs", ADMIN, cegsDoUsuario),
  rota("GET", "/api/admin/metricas", ADMIN, metricas),
  rota("GET", "/api/admin/sistema", ADMIN, sistema),
];
