/**
 * Cadastro de comunidade: a conta (Google ou e-mail) pede, a admin da plataforma decide. Só a
 * aprovação cria a comunidade e muda o role; ninguém vira GOM sozinha.
 */

import { z } from "zod";
import type { CadastroComunidade, MeuCadastroComunidade } from "../src/app/lib/comunidade-types";
import type { AuthUser } from "../src/app/lib/auth";
import { LIMITES, tentar } from "./auth/limite";
import {
  auditar,
  avatarSql,
  notificar,
  notificarAdmins,
  novoId,
  transacao,
  violouUnique,
} from "./comum";
import { arroba } from "./comunidade";
import { gravarAceite, versaoAtual } from "./privacidade";
import { ErroHttp, agoraIso, corpo, json, naoEncontrado } from "./http";
import { rota, type Ctx } from "./rotas";

export const CadastroComunidadeSchema = z.object({
  nome: z.string().trim().min(3, "informe o nome da comunidade.").max(80),
  instagram: z.string().trim().max(60).default("").transform(arroba),
  mensagem: z.string().trim().max(500).default(""),
  /** Termo de responsabilidade da GOM. */
  aceite: versaoAtual("GOM"),
});

/** Uma conta tem um papel só: quem já compra em uma comunidade perderia o acesso às compras. */
const JA_E_JOINER = `(EXISTS (SELECT 1 FROM comunidade_joiners WHERE joiner_id = ?1)
  OR EXISTS (SELECT 1 FROM pedidos_mercari WHERE joiner_id = ?1)
  OR EXISTS (SELECT 1 FROM claims WHERE joiner_id = ?1))`;

/** Comandos que tornam a conta GOM, dona de uma comunidade nova (se ainda não tiver equipe). */
export function virarGom(
  db: D1Database,
  alvo: { id: string; email: string; nome: string; username: string },
  comunidade: { nome: string; instagram?: string | null },
  porId: string,
): D1PreparedStatement[] {
  const semEquipe = `NOT EXISTS (SELECT 1 FROM comunidade_membros WHERE user_id = ?1)`;
  return [
    db
      .prepare(
        `INSERT INTO comunidades (id, nome, instagram, gom_id)
         SELECT ?2, ?3, ?4, ?1 WHERE ${semEquipe}
           AND NOT EXISTS (SELECT 1 FROM comunidades WHERE gom_id = ?1)`,
      )
      .bind(alvo.id, novoId("com"), comunidade.nome, comunidade.instagram ?? null),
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
      .bind(alvo.id, alvo.email, alvo.nome, alvo.username, porId),
  ];
}

// ── Quem pede ───────────────────────────────────────────────────────────────

/** Registra o pedido e avisa as admins. Usado também no fim do cadastro da conta. */
export async function pedirComunidade(
  db: D1Database,
  user: AuthUser,
  d: z.infer<typeof CadastroComunidadeSchema>,
): Promise<void> {
  if (!(await tentar(db, `comunidade:${user.id}`, LIMITES.comunidade))) {
    throw new ErroHttp(429, "muitos pedidos. tente de novo amanhã.");
  }
  const id = novoId("cad");
  const pedido = {
    sql: `NOT ${JA_E_JOINER} AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND role = 'JOINER')`,
    binds: [user.id],
  };
  try {
    await transacao(
      db,
      pedido,
      "esta conta já participa de CEGs como joiner. crie outra conta, com outro e-mail, para a sua comunidade.",
      [
        db
          .prepare(
            `INSERT INTO comunidade_cadastros (id, user_id, nome, instagram, mensagem)
             VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(id, user.id, d.nome, d.instagram || null, d.mensagem || null),
        gravarAceite(db, user.id, "GOM", false),
        auditar(db, user, "COMUNIDADE", `pediu o cadastro da comunidade ${d.nome}`, id),
        notificarAdmins(db, {
          tipo: "MODERACAO",
          titulo: "nova comunidade para aprovar 🏡",
          mensagem: `${user.username} quer cadastrar a comunidade ${d.nome}.`,
          link: "/usuarios",
        }),
      ],
    );
  } catch (e) {
    if (violouUnique(e)) throw new ErroHttp(409, "seu pedido já está em análise.");
    throw e;
  }
}

async function meu({ db, user }: Ctx) {
  const row = await db
    .prepare(
      `SELECT id, nome, status, resposta, criado_em AS criadoEm FROM comunidade_cadastros
        WHERE user_id = ? AND status <> 'APROVADO' ORDER BY rowid DESC LIMIT 1`,
    )
    .bind(user.id)
    .first<MeuCadastroComunidade>();
  return json(row);
}

async function pedir({ db, user, request }: Ctx) {
  await pedirComunidade(db, user, await corpo(request, CadastroComunidadeSchema));
  return json({ ok: true }, 201);
}

async function cancelar({ db, user }: Ctx) {
  const { meta } = await db
    .prepare(`DELETE FROM comunidade_cadastros WHERE user_id = ? AND status = 'PENDENTE'`)
    .bind(user.id)
    .run();
  if (!meta.changes) throw naoEncontrado();
  return json({ ok: true });
}

// ── Admin da plataforma ─────────────────────────────────────────────────────

interface Row {
  id: string;
  user_id: string;
  nome: string;
  instagram: string | null;
  mensagem: string | null;
  criado_em: string;
  gom_nome: string;
  username: string;
  email: string;
  email_verificado: number;
  avatar: string | null;
}

const SELECT = `SELECT s.id, s.user_id, s.nome, s.instagram, s.mensagem, s.criado_em,
    u.nome AS gom_nome, u.username, u.email, u.email_verificado, ${avatarSql("u")} AS avatar
  FROM comunidade_cadastros s JOIN users u ON u.id = s.user_id`;

async function pendentes({ db }: Ctx) {
  const { results } = await db
    .prepare(
      `${SELECT} WHERE s.status = 'PENDENTE' AND u.status = 'ATIVO' ORDER BY s.criado_em LIMIT 200`,
    )
    .all<Row>();
  return json(
    results.map((r): CadastroComunidade => ({
      id: r.id,
      nome: r.nome,
      instagram: r.instagram ?? undefined,
      mensagem: r.mensagem ?? undefined,
      criadoEm: r.criado_em,
      gom: {
        nome: r.gom_nome,
        username: r.username,
        email: r.email,
        emailVerificado: !!r.email_verificado,
        avatarUrl: r.avatar ?? undefined,
      },
    })),
  );
}

const DecidirSchema = z.object({ resposta: z.string().trim().max(500).default("") });

const decidir = (aprovar: boolean) =>
  async function ({ db, user, request, params }: Ctx) {
    const { resposta } = await corpo(request, DecidirSchema);
    const s = await db.prepare(`${SELECT} WHERE s.id = ?`).bind(params["id"]).first<Row>();
    if (!s) throw naoEncontrado();
    const alvo = { id: s.user_id, email: s.email, nome: s.gom_nome, username: s.username };
    const agora = agoraIso();
    await transacao(
      db,
      {
        sql: `EXISTS (SELECT 1 FROM comunidade_cadastros WHERE id = ?2 AND user_id = ?1 AND status = 'PENDENTE')
          ${
            aprovar
              ? `AND NOT ${JA_E_JOINER}
                 AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND role = 'JOINER' AND status = 'ATIVO')`
              : ""
          }`,
        binds: [s.user_id, s.id],
      },
      aprovar
        ? "não dá para aprovar: o pedido já foi respondido ou a conta já participa de uma comunidade."
        : "este pedido já foi respondido.",
      [
        db
          .prepare(
            `UPDATE comunidade_cadastros SET status = ?, resposta = ?, decidido_por_id = ?,
                    decidido_em = ? WHERE id = ?`,
          )
          .bind(aprovar ? "APROVADO" : "RECUSADO", resposta || null, user.id, agora, s.id),
        ...(aprovar
          ? [
              db
                .prepare(`UPDATE users SET role = 'GOM', atualizado_em = ? WHERE id = ?`)
                .bind(agora, s.user_id),
              ...virarGom(db, alvo, s, user.id),
              // Pedidos para entrar em outras comunidades não valem para uma GOM
              db
                .prepare(
                  `DELETE FROM comunidade_pedidos WHERE joiner_id = ? AND status = 'PENDENTE'`,
                )
                .bind(s.user_id),
            ]
          : []),
        auditar(
          db,
          user,
          "COMUNIDADE",
          `${aprovar ? "aprovou" : "recusou"} a comunidade ${s.nome}, de ${s.username}`,
          s.id,
        ),
        aprovar
          ? notificar(
              db,
              s.user_id,
              {
                tipo: "MODERACAO",
                titulo: `a ${s.nome} está no ar 🎉`,
                mensagem:
                  "sua comunidade foi aprovada. confira as taxas e passe o código de entrada para as suas joiners.",
                link: "/ajustes",
              },
              "GOM",
            )
          : notificar(db, s.user_id, {
              tipo: "MODERACAO",
              titulo: "cadastro da comunidade recusado",
              mensagem: `a ${s.nome} não foi aprovada.${resposta ? ` “${resposta}”` : ""}`,
              link: "/inicio",
            }),
      ],
    );
    return json({ ok: true });
  };

export const rotasCadastroComunidade = [
  rota("GET", "/api/cadastro-comunidade", ["JOINER"], meu),
  rota("POST", "/api/cadastro-comunidade", ["JOINER"], pedir),
  rota("DELETE", "/api/cadastro-comunidade", ["JOINER"], cancelar),
  rota("GET", "/api/admin/comunidades", ["ADMIN"], pendentes),
  rota("POST", "/api/admin/comunidades/:id/aprovar", ["ADMIN"], decidir(true)),
  rota("POST", "/api/admin/comunidades/:id/recusar", ["ADMIN"], decidir(false)),
];
