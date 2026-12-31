// ---------------------------------------------------------------------------
// Tipos e helpers de autenticação (sem estado).
// O estado da sessão vive em AuthService (src/app/services/auth.service.ts).
// ---------------------------------------------------------------------------

import type { DocumentoAceite } from "./legal";
import type { GrupoPush } from "./notificacoes-types";
import type { ProgressoTutorial } from "./tutorial";
import type { DadosCadastroComunidade, PapelComunidade } from "./comunidade-types";

export type UserRole = "ADMIN" | "GOM" | "JOINER";

/** Intervalo mínimo entre duas trocas de @ (a escolha no cadastro não conta). */
export const DIAS_TROCA_USERNAME = 30;

/**
 * `role`, `comunidade*` e `papel` são os da comunidade em que a pessoa está: o mesmo login pode ser
 * JOINER em uma e GOM (admin ou responsável) em outra.
 */
export interface AuthUser {
  id: string;
  email: string;
  username: string;
  nome: string;
  role: UserRole;
  /** False para quem só entrou com o Google e ainda não criou a senha. */
  temSenha: boolean;
  /** Já informou a data de nascimento (contas antigas informam no próximo aceite). */
  temNascimento: boolean;
  /** Documentos em vigor que a conta ainda não aceitou; enquanto houver, a API não libera dados. */
  aceitesPendentes: DocumentoAceite[];
  /** Tutorial do role atual; ausente se ele ainda não abriu para a conta. */
  tutorial?: ProgressoTutorial;
  avatarUrl?: string;
  telefone?: string;
  /** Aceitou receber avisos de pagamento no WhatsApp. */
  whatsappPagamentos?: boolean;
  faves?: string;
  wishlistUrl?: string;
  /** Outros joiners veem só nome, @, foto e capa. */
  perfilPrivado?: boolean;
  /** Mostra o telefone para a comunidade, no perfil e nos anúncios. */
  telefoneVisivel?: boolean;
  /** Grupos de avisos que não chegam como push, em nenhum aparelho. */
  pushDesligados: GrupoPush[];
  /** Data (ISO) em que a próxima troca de @ será liberada; ausente se já pode trocar. */
  usernameLiberadoEm?: string;
  /** Data (ISO) em que os dados serão apagados; só com um pedido de exclusão em andamento. */
  exclusaoEm?: string;
  /** Só para GOM. Conta dona da comunidade (escopo dos dados). Igual a `id` para a dona. */
  gomId?: string;
  comunidadeId?: string;
  comunidadeNome?: string;
  /** Endereço da logo da comunidade; ausente = a da KNODORI. */
  comunidadeLogo?: string;
  papel?: PapelComunidade;
}

/** Contas conectadas ao mesmo tempo no mesmo aparelho. */
export const MAX_CONTAS = 5;

/** Conta conectada neste aparelho, para o seletor do menu da foto. */
export interface ContaConectada {
  id: string;
  nome: string;
  /** Vazio enquanto o cadastro não foi concluído. */
  username: string;
  avatarUrl?: string;
  atual: boolean;
}

/**
 * Conta, comunidade e papel em que a aba está. Vai em toda chamada à API: se outra aba trocou de conta ou
 * de comunidade, o servidor recusa (412) em vez de gravar no lugar errado.
 */
export const CABECALHO_CONTEXTO = "x-knodori-contexto";
export const contextoDe = (u: Pick<AuthUser, "id" | "comunidadeId" | "role">) =>
  `${u.id}.${u.comunidadeId ?? ""}.${u.role}`;

export interface OnboardingData {
  nome: string;
  telefone: string;
  username: string;
  avatarUrl?: string;
  /** Só para GOM: pede o cadastro da comunidade junto com o perfil. */
  comunidade?: DadosCadastroComunidade;
  /** Versão dos termos (e da política) aceita. */
  aceiteTermos: string;
  /** AAAA-MM-DD. Só a idade aparece, e só para a equipe da comunidade e a administração. */
  nascimento: string;
}

// Estados possíveis da sessão
export type AuthStatus = "loading" | "unauthenticated" | "authenticated";

/** Página inicial de quem entrou. O caminho é o mesmo para todos; o role escolhe a tela. */
export const ROTA_INICIO = "/inicio";
/** Ao abrir o app: a pessoa escolhe a comunidade, o papel ou a conta antes do dashboard. */
export const ROTA_ACESSO = "/acesso";

/** WhatsApp com DDD, celular ou fixo, com ou sem o 55. Obrigatório ao criar a conta. */
export const telefoneValido = (s: string) =>
  /^(55)?[1-9]{2}(9\d{8}|[2-8]\d{7})$/.test(s.replace(/\D/g, ""));

/** Não há idade mínima. Até esta idade, a equipe da comunidade é avisada. */
export const IDADE_AVISO = 16;

export const avisarIdade = (idade: number | null | undefined): idade is number =>
  typeof idade === "number" && idade <= IDADE_AVISO;

/** Hoje no Brasil, AAAA-MM-DD. */
export const dataDeHoje = (): string =>
  new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Anos completos hoje; null se a data não existe ou não faz sentido. */
export function idadeDe(nascimento: string | null | undefined): number | null {
  if (!nascimento || !/^\d{4}-\d{2}-\d{2}$/.test(nascimento)) return null;
  const data = new Date(`${nascimento}T00:00:00Z`);
  // "2000-02-31" viraria outro dia
  if (Number.isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== nascimento) return null;
  const hoje = dataDeHoje();
  const fezAniversario = hoje.slice(5) >= nascimento.slice(5);
  const idade = +hoje.slice(0, 4) - +nascimento.slice(0, 4) - (fezAniversario ? 0 : 1);
  return idade >= 0 && idade <= 120 ? idade : null;
}

/** Tem 18 anos ou mais. */
export const ehMaior = (nascimento: string | null | undefined) => (idadeDe(nascimento) ?? 0) >= 18;

/** O que está errado na data informada; null se está certa. */
export const erroNascimento = (nascimento: string): string | null =>
  idadeDe(nascimento) === null ? "informe a sua data de nascimento." : null;

/** "@ana.k", "ana.k" ou um e-mail. O @ de usuário só pode estar no começo. */
export const pareceEmail = (s: string) => s.trim().indexOf("@") > 0;

/** Validação básica de e-mail. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Regra da senha nova (servidor e telas): 8 a 200 caracteres, com letras e números. */
export const senhaAceita = (p: string) =>
  p.length >= 8 && p.length <= 200 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);

/** Calcula a força da senha (0–4). */
export function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
} {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  const labels = ["muito fraca", "fraca", "média", "forte", "muito forte"];
  return { score: score as 0 | 1 | 2 | 3 | 4, label: labels[score] };
}

export const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
