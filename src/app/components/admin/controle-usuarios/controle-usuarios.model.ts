import type { UserStatus, VinculoConta } from "@/lib/admin-types";
import type { UserRole } from "@/lib/auth";

// ---------------------------------------------------------------------------
// Metadados de exibição
// ---------------------------------------------------------------------------

export const ROLE_META: Record<UserRole, { label: string; badge: string }> = {
  ADMIN: { label: "admin", badge: "bg-purple-50 text-purple-700 ring-1 ring-purple-200" },
  GOM: { label: "GOM", badge: "bg-primary/10 text-primary ring-1 ring-primary/30" },
  JOINER: { label: "joiner", badge: "bg-blue-50 text-blue-700 ring-1 ring-blue-200" },
};

export const STATUS_META: Record<UserStatus, { label: string; badge: string }> = {
  ATIVO: { label: "ativa", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  SUSPENSO: { label: "suspensa", badge: "bg-red-50 text-red-700 ring-1 ring-red-200" },
};

export const PAPEL_META: Record<VinculoConta["papel"], { label: string; badge: string }> = {
  DONA: { label: "responsável", badge: ROLE_META.GOM.badge },
  ADMIN: { label: "admin", badge: "bg-lime-50 text-lime-700 ring-1 ring-lime-200" },
  JOINER: { label: "joiner", badge: ROLE_META.JOINER.badge },
};

export const ROLE_OPTIONS: UserRole[] = ["JOINER", "GOM", "ADMIN"];

export interface PendingRoleChange {
  userId: string;
  userName: string;
  currentRole: UserRole;
  newRole: UserRole;
}

export const DIALOG_OVERLAY_CLS =
  "fixed inset-0 z-40 bg-black/30 backdrop-blur-sm animate-in fade-in duration-150";

export const DIALOG_CONTENT_CLS =
  "fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 cozy-card p-6 shadow-2xl animate-in zoom-in-95 fade-in duration-150";

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
}
