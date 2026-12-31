/**
 * Limite de tentativas (contra força bruta), contado no D1 numa janela fixa.
 */

export interface Regra {
  max: number;
  janelaMin: number;
}

export const LIMITES = {
  /** Senha errada na mesma conta, pelo e-mail ou pelo @. */
  loginConta: { max: 5, janelaMin: 15 },
  /** Senha errada vinda do mesmo IP (vários e-mails). */
  loginIp: { max: 20, janelaMin: 15 },
  /** Senha atual errada na própria conta (trocar senha, ações de admin). */
  senhaConta: { max: 5, janelaMin: 15 },
  /** Contas criadas pelo mesmo IP. */
  registroIp: { max: 10, janelaMin: 60 },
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
} satisfies Record<string, Regra>;

const inicioJanela = (regra: Regra) =>
  new Date(Date.now() - regra.janelaMin * 60_000).toISOString();

/** True se a chave estourou o limite dentro da janela. */
export async function bloqueado(db: D1Database, chave: string, regra: Regra): Promise<boolean> {
  const row = await db
    .prepare(`SELECT falhas, janela_inicio FROM tentativas_login WHERE chave = ?`)
    .bind(chave)
    .first<{ falhas: number; janela_inicio: string }>();
  return !!row && row.janela_inicio >= inicioJanela(regra) && row.falhas >= regra.max;
}

/** Soma uma tentativa (recomeça a contagem se a janela anterior já passou). */
export async function contar(db: D1Database, chave: string, regra: Regra): Promise<void> {
  const limite = inicioJanela(regra);
  await db
    .prepare(
      `INSERT INTO tentativas_login (chave, falhas, janela_inicio) VALUES (?1, 1, ?2)
       ON CONFLICT(chave) DO UPDATE SET
         falhas = CASE WHEN janela_inicio < ?3 THEN 1 ELSE falhas + 1 END,
         janela_inicio = CASE WHEN janela_inicio < ?3 THEN ?2 ELSE janela_inicio END`,
    )
    .bind(chave, new Date().toISOString(), limite)
    .run();
}

/**
 * Conta a tentativa ANTES de conferir a senha e diz se ela ainda cabe no limite: tentativas
 * simultâneas não passam juntas. Chame `zerar` quando a senha estiver certa.
 */
export async function tentar(db: D1Database, chave: string, regra: Regra): Promise<boolean> {
  await contar(db, chave, regra);
  const row = await db
    .prepare(`SELECT falhas FROM tentativas_login WHERE chave = ?`)
    .bind(chave)
    .first<{ falhas: number }>();
  return !!row && row.falhas <= regra.max;
}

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
