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
