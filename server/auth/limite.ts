/**
 * Limite de tentativas (contra força bruta), contado no D1 numa janela fixa.
 */

import { ErroHttp, ipDe } from "../http";

export interface Regra {
  max: number;
  janelaMin: number;
}

export const LIMITES = {
  /** Senha errada na mesma conta e no mesmo IP, pelo e-mail ou pelo @. */
  loginConta: { max: 5, janelaMin: 15 },
  /**
   * Senha errada na mesma conta, somando todos os IPs. É alto porque o @ é público: com o limite
   * curto, qualquer pessoa bloquearia o login de outra.
   */
  loginContaTotal: { max: 50, janelaMin: 15 },
  /** Senha errada vinda do mesmo IP (vários e-mails). */
  loginIp: { max: 20, janelaMin: 15 },
  /** Senha atual errada na própria conta (trocar senha, ações de admin). */
  senhaConta: { max: 5, janelaMin: 15 },
  /** Cadastros pelo mesmo IP, também os recusados porque o e-mail já tem conta. */
  registroIp: { max: 10, janelaMin: 60 },
  /** Idas ao login do Google pelo mesmo IP: cada uma grava uma linha até voltar ou vencer. */
  googleIp: { max: 60, janelaMin: 15 },
  /** Links de recuperação de senha pedidos (ou tentados) pelo mesmo IP. */
  esqueciIp: { max: 10, janelaMin: 60 },
  /** E-mails de recuperação enviados para a mesma conta. */
  esqueciConta: { max: 3, janelaMin: 60 },
  /** Pedidos de cadastro de comunidade da mesma conta. */
  comunidade: { max: 5, janelaMin: 24 * 60 },
  /** Cópias dos próprios dados baixadas pela mesma conta. */
  dados: { max: 10, janelaMin: 60 },
  /** Interesses mostrados em anúncios: cada um avisa quem vende. */
  interesse: { max: 30, janelaMin: 60 },
  /** Códigos de comunidade digitados pela mesma conta. */
  entrada: { max: 10, janelaMin: 60 },
  /** Comunidades abertas em que a mesma conta entra: cada uma avisa a equipe. */
  entrar: { max: 20, janelaMin: 60 },
  /** Mensagens diretas e do suporte da mesma conta. */
  mensagem: { max: 60, janelaMin: 5 },
  /** Mensagens no chat de claims e claims pela vitrine da mesma conta. */
  claim: { max: 120, janelaMin: 5 },
  /** Pedidos mercari da mesma conta. */
  pedido: { max: 30, janelaMin: 60 },
} satisfies Record<string, Regra>;

const inicioJanela = (regra: Regra) =>
  new Date(Date.now() - regra.janelaMin * 60_000).toISOString();

/**
 * Conta a tentativa ANTES de conferir a senha e diz se ela ainda cabe no limite, em um comando só:
 * tentativas simultâneas não passam juntas. Recomeça a contagem se a janela anterior já passou.
 * Chame `zerar` ou `devolver` quando a senha estiver certa.
 */
export async function tentar(db: D1Database, chave: string, regra: Regra): Promise<boolean> {
  const row = await db
    .prepare(
      `INSERT INTO tentativas_login (chave, falhas, janela_inicio) VALUES (?1, 1, ?2)
       ON CONFLICT(chave) DO UPDATE SET
         falhas = CASE WHEN janela_inicio < ?3 THEN 1 ELSE falhas + 1 END,
         janela_inicio = CASE WHEN janela_inicio < ?3 THEN ?2 ELSE janela_inicio END
       RETURNING falhas`,
    )
    .bind(chave, new Date().toISOString(), inicioJanela(regra))
    .first<{ falhas: number }>();
  return !!row && row.falhas <= regra.max;
}

/** Tira das contagens uma tentativa que deu certo, sem perdoar as erradas de outras pessoas. */
export async function devolver(db: D1Database, chaves: string[]): Promise<void> {
  await db
    .prepare(
      `UPDATE tentativas_login SET falhas = max(falhas - 1, 0)
        WHERE chave IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(chaves))
    .run();
}

const RITMO = {
  mensagem: { regra: LIMITES.mensagem, erro: "muitas mensagens seguidas." },
  claim: { regra: LIMITES.claim, erro: "muitas mensagens e claims seguidos." },
  pedido: { regra: LIMITES.pedido, erro: "muitos pedidos seguidos." },
} satisfies Record<string, { regra: Regra; erro: string }>;

/** Freia o envio em massa de ações que avisam outras pessoas. Folgado para o uso normal. */
export async function exigirRitmo(
  db: D1Database,
  contaId: string,
  acao: keyof typeof RITMO,
): Promise<void> {
  const { regra, erro } = RITMO[acao];
  if (!(await tentar(db, `${acao}:${contaId}`, regra))) {
    throw new ErroHttp(429, `${erro} espere alguns minutos e tente de novo.`);
  }
}

/**
 * IP para as chaves de limite. No IPv6 vale a rede /64, que é o que cada cliente recebe: trocar de
 * endereço dentro dela não renova as tentativas.
 */
export function ipDoLimite(request: Request): string {
  const ip = ipDe(request);
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [antes, depois] = ip.toLowerCase().split("::");
  const grupos = antes ? antes.split(":") : [];
  if (depois !== undefined) {
    const fim = depois ? depois.split(":") : [];
    while (grupos.length + fim.length < 8) grupos.push("0");
    grupos.push(...fim);
  }
  return grupos.slice(0, 4).join(":");
}

/** Chaves do login de uma conta: a de cada IP (`login:<conta>:<ip>`) e a soma (`login:<conta>`). */
export const chaveLogin = (conta: string, ip?: string) => `login:${conta}${ip ? `:${ip}` : ""}`;

/** SQL (?1 = `chaveLogin(conta)`): todas as contagens de login da conta. */
export const LOGINS_DA_CONTA = `DELETE FROM tentativas_login
  WHERE chave = ?1 OR substr(chave, 1, length(?1) + 1) = ?1 || ':'`;

export async function zerar(db: D1Database, chave: string): Promise<void> {
  await db.prepare(`DELETE FROM tentativas_login WHERE chave = ?`).bind(chave).run();
}

/** Apaga as contagens vencidas (a maior janela é de 1 dia): a chave pode ter e-mail ou IP. */
export async function limparTentativas(db: D1Database): Promise<void> {
  await db
    .prepare(`DELETE FROM tentativas_login WHERE janela_inicio < ?`)
    .bind(new Date(Date.now() - 24 * 60 * 60_000).toISOString())
    .run();
}
