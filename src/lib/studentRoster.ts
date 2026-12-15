// These are registration statuses (students.status), separate from onboarding or risk signals.
export const STUDENT_RECORD_STATUS_FILTERS = [
  { id: "interested", label: "Interessado", plural: "Interessados" },
  { id: "active", label: "Ativo", plural: "Ativos" },
  { id: "pending", label: "Pendente", plural: "Pendentes" },
  { id: "awaiting_renewal", label: "Aguardando renovação", plural: "Aguardando renovação" },
  { id: "inactive", label: "Inativo", plural: "Inativos" },
] as const;

export function studentRecordStatusLabel(status: string) {
  return STUDENT_RECORD_STATUS_FILTERS.find(option => option.id === status)?.label ?? status;
}

export function countStudentRecords(students: readonly { status: string }[]) {
  const byStatus = new Map<string, number>();
  for (const { status } of students) byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
  return { total: students.length, byStatus };
}

// Portfolio ownership is the current student assignment. Enrollment and historical
// performance attribution have their own trainer fields and answer different questions.
export const PORTFOLIO_TRAINER_COLUMN = "assigned_trainer_id";
export const PORTFOLIO_TRAINER_LABEL = "Professor da carteira";
export const OPEN_ENROLLMENT_STATUSES = ["active", "awaiting_training", "awaiting_renewal"];

export interface StudentContractSummary {
  planId: string | null;
  planName: string | null;
  termUnverified?: true;
  /** Último dia do contrato vigente (AAAA-MM-DD), quando conhecido. */
  endDate?: string | null;
}

/**
 * Aviso de renovação na lista de alunos. O status do cadastro só vira "Aguardando renovação"
 * no dia seguinte ao fim do plano; até lá o aluno aparece "Ativo". Este aviso aparece antes,
 * dentro da antecedência configurada em Produto (renewal_notice_days).
 */
export function contractRenewalNotice(
  contract: StudentContractSummary | null | undefined,
  todayYmd: string,
  noticeDays: number,
): string | null {
  const end = contract?.endDate;
  if (!end || !/^\d{4}-\d{2}-\d{2}$/.test(end) || !/^\d{4}-\d{2}-\d{2}$/.test(todayYmd)) return null;
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${todayYmd}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(days) || days < 0 || days > noticeDays) return null;
  if (days === 0) return "Renovar: plano vence hoje";
  if (days === 1) return "Renovar: plano vence amanhã";
  return `Renovar: plano vence em ${days} dias`;
}

export function studentContractLabel(contract: StudentContractSummary | null | undefined) {
  if (contract === undefined) return "Contrato indisponível: falha de leitura";
  if (contract === null) return "Sem plano contratado vigente";
  if (contract.termUnverified) return "Vigência do contrato não confirmada";
  if (!contract.planId) return "Matrícula vigente sem plano vinculado";
  return `Plano contratado vigente: ${contract.planName ?? "nome indisponível"}`;
}
