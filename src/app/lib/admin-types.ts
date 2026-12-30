import type { UserRole } from "@/lib/auth";

// ---------------------------------------------------------------------------
// Usuário global (visão Admin)
// ---------------------------------------------------------------------------

export type UserStatus = "ATIVO" | "SUSPENSO";

export interface GlobalUser {
  id: string;
  username: string;
  nome: string;
  email: string;
  avatarUrl: string | null;
  /** null em contas antigas, até o próximo aceite dos termos. */
  idade: number | null;
  role: UserRole;
  status: UserStatus;
  cadastro: string; // ISO date
  ultimaAtividade: string; // ISO date
  totalCegs: number; // CEGs abertas (relevante para GOM)
}

// ---------------------------------------------------------------------------
// Métricas (GET /api/admin/metricas)
// ---------------------------------------------------------------------------

export interface PontoMetrica {
  mes: string; // "2026-06"
  faturamento: number; // BRL já pago
  vendas: number; // pedidos e itens pagos
  solicitacoes: number; // pedidos e claims recebidos
}

// ---------------------------------------------------------------------------
// Sistema (GET /api/admin/sistema)
// ---------------------------------------------------------------------------

export interface DbStatus {
  latenciaMs: number;
  versaoMigracao: string | null;
  ultimaMigracao: string | null; // ISO
}

/** Só o começo da chave: a chave completa nunca sai do servidor. */
export interface ChaveApi {
  id: string;
  label: string;
  prefixo: string;
  ultimoUso: string | null; // ISO
}

/** Comunidade vista pela administração da plataforma: só contagens e quem responde por ela. */
export interface ComunidadeAtiva {
  id: string;
  nome: string;
  instagram?: string;
  logoUrl?: string;
  criadaEm: string; // ISO
  responsavel: {
    id: string;
    nome: string;
    username: string;
    avatarUrl?: string;
    /** false: conta suspensa ou que deixou de ser GOM. */
    ativa: boolean;
  };
  joiners: number;
  /** Sem contar quem é responsável. */
  admins: number;
  cegsAbertas: number;
  /** Última vez que alguém da equipe abriu a comunidade. */
  ultimoAcesso?: string; // ISO
}
