/** Administração da plataforma: usuários, métricas, sistema e chaves. Só role ADMIN. */

import { z } from "zod";
import type {
  ChaveApi,
  ComunidadeAtiva,
  DbStatus,
  GlobalUser,
  PontoMetrica,
  VinculoConta,
} from "../src/app/lib/admin-types";
import { idadeDe } from "../src/app/lib/auth";
import { dataExclusao } from "../src/app/lib/legal";
import { conferirSenha } from "./auth/cripto";
import { LIMITES, tentar, zerar } from "./auth/limite";
import { equipesDaConta } from "./auth/usuario";
import { criarComunidade } from "./cadastro-comunidade";
import { auditar, avatarSql, novoId, urlDaLogo } from "./comum";
import { enviarEmail } from "./email";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado, origemPublica } from "./http";
import { rota, type Ctx } from "./rotas";

/** Papel da conta em cada comunidade: responsável, admin e joiner, nessa ordem. */
const VINCULOS = `(SELECT json_group_array(json_object('comunidade', nome, 'papel', papel)) FROM (
    SELECT c.nome, m.papel, CASE m.papel WHEN 'DONA' THEN 0 ELSE 1 END AS ordem
      FROM comunidade_membros m JOIN comunidades c ON c.id = m.comunidade_id
     WHERE m.user_id = u.id AND m.status = 'ATIVO'
    UNION ALL
    SELECT c.nome, 'JOINER', 2 FROM comunidade_joiners j
      JOIN comunidades c ON c.id = j.comunidade_id WHERE j.joiner_id = u.id
    ORDER BY ordem, nome))`;

const SELECT_USUARIO = `SELECT u.id, u.username, u.nome, u.email, u.role, u.status, u.nascimento,
    u.exclusao_pedida_em, ${VINCULOS} AS vinculos,
    ${avatarSql("u")} AS avatarUrl, u.criado_em AS cadastro,
    COALESCE(u.ultima_atividade, u.criado_em) AS ultimaAtividade,
    (SELECT COUNT(*) FROM comunidade_membros m JOIN cegs c ON c.comunidade_id = m.comunidade_id
      WHERE m.user_id = u.id AND u.role = 'GOM' AND c.status <> 'FINALIZADA' AND c.avulsos = 0) AS totalCegs
  FROM users u`;

type UsuarioRow = Omit<GlobalUser, "idade" | "vinculos" | "exclusaoEm"> & {
  nascimento: string | null;
  exclusao_pedida_em: string | null;
  vinculos: string;
};

/** Da data de nascimento, só a idade sai do servidor. */
function paraUsuario({ nascimento, exclusao_pedida_em, vinculos, ...u }: UsuarioRow): GlobalUser {
  const lista = JSON.parse(vinculos) as Omit<VinculoConta, "pausado">[];
  return {
    ...u,
    idade: idadeDe(nascimento),
    exclusaoEm: exclusao_pedida_em && dataExclusao(exclusao_pedida_em),
    vinculos: lista.map((v) => ({ ...v, pausado: v.papel !== "JOINER" && u.role !== "GOM" })),
  };
}

async function listarUsuarios({ db }: Ctx) {
  // Quem ainda não escolheu o @ aparece sem o provisório
  const { results } = await db
    .prepare(
      `${SELECT_USUARIO} WHERE u.onboarding_ok = 1 AND u.excluida_em IS NULL ORDER BY u.criado_em DESC, u.id`,
    )
    .all<UsuarioRow>();
  return json(results.map(paraUsuario));
}

const buscarUsuario = async (db: D1Database, id: string) => {
  const row = await db
    .prepare(`${SELECT_USUARIO} WHERE u.id = ? AND u.onboarding_ok = 1 AND u.excluida_em IS NULL`)
    .bind(id)
    .first<UsuarioRow>();
  if (!row) throw naoEncontrado();
  return paraUsuario(row);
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
  /** Só para trocar o e-mail, que é por onde se recupera a senha da conta. */
  senha: z.string().max(200).optional(),
});

/** Confere a senha da própria admin antes de uma ação que dá acesso a uma conta. */
async function exigirSenhaDeAdmin({ db, user, sessao }: Ctx, senha: string | undefined) {
  if (!senha) throw new ErroHttp(400, "digite sua senha de admin.");
  const chave = `senha:${user.id}`;
  if (!(await tentar(db, chave, LIMITES.senhaConta))) {
    throw new ErroHttp(429, "muitas tentativas. aguarde alguns minutos e tente de novo.");
  }
  const hash = sessao.row.password_hash;
  if (!hash || !(await conferirSenha(senha, hash))) throw new ErroHttp(400, "senha incorreta.");
  await zerar(db, chave);
}

/** Para o endereço antigo: quem usa a conta fica sabendo, mesmo sem abrir o app. */
const avisoEmailTrocado = (para: string) => {
  const texto =
    "a administração da KNODORI trocou o e-mail da sua conta. este endereço não serve mais para entrar nem para recuperar a senha. se você não pediu essa troca, entre com o seu @ e fale com o suporte, no menu da sua foto.";
  return {
    para,
    assunto: "o e-mail da sua conta KNODORI mudou",
    texto,
    html: `<div style="font-family:sans-serif;max-width:480px;margin:auto;color:#222"><p>${texto}</p></div>`,
  };
};

async function editarUsuario(ctx: Ctx) {
  const { db, env, user, request, params, url } = ctx;
  const { nome, email, senha } = await corpo(request, EditarSchema);
  const alvo = await buscarUsuario(db, params["id"]);
  if (alvo.role === "ADMIN" && alvo.id !== user.id) {
    throw new ErroHttp(403, "contas de admin não são alteradas por aqui.");
  }
  const trocaEmail = email !== alvo.email.toLowerCase();
  if (trocaEmail) await exigirSenhaDeAdmin(ctx, senha);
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
      // A equipe guarda uma cópia do e-mail: a antiga não pode ficar presa a esta conta, porque o
      // endereço pode ir para outra pessoa
      db
        .prepare(`UPDATE comunidade_membros SET email = ?1 WHERE user_id = ?2`)
        .bind(email, alvo.id),
      // Links de recuperação que foram para o endereço antigo
      ...(trocaEmail
        ? [db.prepare(`DELETE FROM senha_tokens WHERE user_id = ?`).bind(alvo.id)]
        : []),
      auditar(
        db,
        user,
        "MODERACAO",
        `editou o cadastro de ${alvo.username}${trocaEmail ? " e trocou o e-mail" : ""}`,
        alvo.id,
      ),
    ]);
  } catch (e) {
    if (e instanceof Error && e.message.includes("UNIQUE")) {
      throw new ErroHttp(409, "este e-mail já é de outra conta.");
    }
    throw e;
  }
  if (trocaEmail) {
    await enviarEmail(env, origemPublica(env, url), avisoEmailTrocado(alvo.email)).catch((e) =>
      console.error("aviso de e-mail trocado", e),
    );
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
  senha: z.string().min(1, "digite sua senha de admin.").max(200),
});

/**
 * Troca de role, com a senha da própria admin.
 *   → GOM: sem nenhuma equipe, ganha uma comunidade nova, como dona. As comunidades em que é
 *     joiner continuam.
 *   GOM →: perde o acesso às equipes, mas nada é apagado: os vínculos ficam guardados e voltam
 *     com o acesso de GOM.
 */
async function alterarRole(ctx: Ctx) {
  const { db, user, request } = ctx;
  const { role, senha } = await corpo(request, RoleSchema);
  await exigirSenhaDeAdmin(ctx, senha);

  const alvo = await alvoEditavel(ctx);
  if (alvo.role === role) return json(alvo);

  const comandos = [
    db
      .prepare(`UPDATE users SET role = ?, atualizado_em = ? WHERE id = ? AND role = ?`)
      .bind(role, agoraIso(), alvo.id, alvo.role),
    auditar(db, user, "MODERACAO", `mudou ${alvo.username} de ${alvo.role} para ${role}`, alvo.id),
  ];
  if (role === "GOM") {
    comandos.push(
      ...criarComunidade(
        db,
        alvo,
        { id: novoId("com"), nome: `comunidade de ${alvo.nome}` },
        user.id,
        `NOT EXISTS (SELECT 1 FROM comunidade_membros WHERE user_id = ?1)`,
      ),
    );
  }
  await db.batch(comandos);
  return json(await buscarUsuario(db, alvo.id));
}

/** CEGs ligadas a uma pessoa: as das equipes dela e as que têm itens dela. */
async function cegsDoUsuario({ db, params }: Ctx) {
  const alvo = await buscarUsuario(db, params["id"]);
  const { results } = await db
    .prepare(
      `SELECT c.id, c.nome, c.status FROM cegs c
        WHERE (c.id IN (SELECT ceg_id FROM vw_joiners_da_ceg WHERE joiner_id = ?1)
               OR c.comunidade_id IN (${equipesDaConta("?1")}))
          AND c.avulsos = 0 ORDER BY c.criado_em DESC`,
    )
    .bind(alvo.id)
    .all();
  return json(results);
}

/**
 * GET /api/admin/comunidades-ativas: quantas pessoas há em cada comunidade e quem responde por ela.
 * Só leitura: a gestão é de quem é responsável, e daqui não saem dados de compras nem de joiners.
 */
async function comunidadesAtivas({ db }: Ctx) {
  const { results } = await db
    .prepare(
      `SELECT c.id, c.nome, c.instagram, c.logo_key, c.criada_em,
              u.id AS gom_id, u.nome AS gom_nome, u.username AS gom_username,
              ${avatarSql("u")} AS gom_avatar, u.role = 'GOM' AND u.status = 'ATIVO' AS gom_ativa,
              (SELECT COUNT(*) FROM comunidade_joiners j JOIN users x ON x.id = j.joiner_id
                WHERE j.comunidade_id = c.id AND x.status = 'ATIVO' AND x.onboarding_ok = 1) AS joiners,
              (SELECT COUNT(*) FROM comunidade_membros m JOIN users x ON x.id = m.user_id
                WHERE m.comunidade_id = c.id AND m.papel = 'ADMIN' AND m.status = 'ATIVO'
                  AND x.status = 'ATIVO' AND x.role = 'GOM') AS admins,
              (SELECT COUNT(*) FROM cegs g WHERE g.comunidade_id = c.id
                  AND g.status <> 'FINALIZADA' AND g.avulsos = 0) AS cegs,
              (SELECT MAX(ultimo_acesso) FROM comunidade_membros m
                WHERE m.comunidade_id = c.id) AS ultimo_acesso
         FROM comunidades c JOIN users u ON u.id = c.gom_id
        ORDER BY c.nome COLLATE NOCASE`,
    )
    .all<{
      id: string;
      nome: string;
      instagram: string | null;
      logo_key: string | null;
      criada_em: string;
      gom_id: string;
      gom_nome: string;
      gom_username: string;
      gom_avatar: string | null;
      gom_ativa: number;
      joiners: number;
      admins: number;
      cegs: number;
      ultimo_acesso: string | null;
    }>();
  return json(
    results.map((r): ComunidadeAtiva => ({
      id: r.id,
      nome: r.nome,
      instagram: r.instagram ?? undefined,
      logoUrl: urlDaLogo(r.logo_key),
      criadaEm: r.criada_em,
      responsavel: {
        id: r.gom_id,
        nome: r.gom_nome,
        username: r.gom_username,
        avatarUrl: r.gom_avatar ?? undefined,
        ativa: !!r.gom_ativa,
      },
      joiners: r.joiners,
      admins: r.admins,
      cegsAbertas: r.cegs,
      ultimoAcesso: r.ultimo_acesso ?? undefined,
    })),
  );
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
    .prepare(`SELECT COUNT(*) AS n FROM cegs WHERE status <> 'FINALIZADA' AND avulsos = 0`)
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
  rota("GET", "/api/admin/comunidades-ativas", ADMIN, comunidadesAtivas),
  rota("GET", "/api/admin/metricas", ADMIN, metricas),
  rota("GET", "/api/admin/sistema", ADMIN, sistema),
];
