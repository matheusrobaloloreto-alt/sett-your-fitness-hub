// Status único do aluno — máquina de estados central para todos os módulos lerem o aluno
// do mesmo jeito (evita cada tela interpretar diferente).
// Fluxo: lead -> anamnese pendente -> avaliação pendente -> aguardando prescrição -> ativo -> risco -> renovação.

import { DEFAULT_COMPANY_PRODUCT_SETTINGS, type CompanyProductSettings } from '../../supabase/functions/_shared/company-product-settings';
type RiskPolicy = Pick<CompanyProductSettings['experience'], 'risk_no_workout_days' | 'renewal_notice_days'>;
export type StudentStatus =
  | "lead"
  | "anamnese_pendente"
  | "avaliacao_pendente"
  | "aguardando_prescricao"
  | "ativo"
  | "risco"
  | "renovacao"
  | "inativo";

export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  lead: "Lead",
  anamnese_pendente: "Anamnese pendente",
  avaliacao_pendente: "Avaliação pendente",
  aguardando_prescricao: "Aguardando prescrição",
  ativo: "Ativo",
  risco: "Em risco",
  renovacao: "Renovação",
  inativo: "Inativo",
};

export const STUDENT_STATUS_COLORS: Record<StudentStatus, string> = {
  lead: "bg-muted text-muted-foreground",
  anamnese_pendente: "bg-amber-500/15 text-amber-600",
  avaliacao_pendente: "bg-amber-500/15 text-amber-600",
  aguardando_prescricao: "bg-blue-500/15 text-blue-600",
  ativo: "bg-emerald-500/15 text-emerald-600",
  risco: "bg-destructive/15 text-destructive",
  renovacao: "bg-orange-500/15 text-orange-600",
  inativo: "bg-muted text-muted-foreground",
};

export interface StudentSignals {
  baseStatus?: string | null;        // students.status do banco (active/awaiting_renewal/inactive...)
  hasAnamnesis?: boolean;
  hasAssessment?: boolean;            // avaliação funcional concluída
  hasActiveWorkout?: boolean;         // prescrição ativa
  daysSinceLastTraining?: number | null;
  paymentOverdue?: boolean;
  cycleEndsInDays?: number | null;    // dias até o fim do ciclo (negativo = vencido)
  /** Dias até o fim do contrato (matrícula). Quando informado, só ele decide "renovação":
   * o fim de um ciclo de treino com contrato vigente é troca de ciclo, não renovação de plano. */
  contractEndsInDays?: number | null;
}

const PAID_PAYMENT_STATUSES = new Set(["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"]);

type PaymentLike = {
  student_id: string; status: string | null; due_date?: string | null; created_at?: string | null;
  enrollment_id?: string | null; plan_id?: string | null; renewal_of_enrollment_id?: string | null;
};

/** A paid charge only replaces an overdue one when it settles the same obligation. */
function settlesSameObligation(overdue: PaymentLike, paid: PaymentLike) {
  if (overdue.enrollment_id) return paid.enrollment_id === overdue.enrollment_id;
  if (overdue.renewal_of_enrollment_id) return paid.renewal_of_enrollment_id === overdue.renewal_of_enrollment_id;
  // Unlinked checkout attempt: replaced only by a later paid checkout for the same plan.
  return !!overdue.plan_id && paid.plan_id === overdue.plan_id;
}

/**
 * Alunos com cobrança realmente em atraso: vencida (OVERDUE, ou PENDING com vencimento
 * passado) e sem pagamento confirmado posterior da MESMA obrigação (mesma matrícula,
 * mesma renovação ou, para checkout sem matrícula, mesmo plano). Um pagamento de outra
 * cobrança não esconde a dívida; estornos não contam como atraso.
 */
export function studentsWithOverduePayments(payments: PaymentLike[], today: string): Set<string> {
  const paidByStudent = new Map<string, PaymentLike[]>();
  for (const payment of payments) {
    if (!PAID_PAYMENT_STATUSES.has(String(payment.status))) continue;
    paidByStudent.set(payment.student_id, [...(paidByStudent.get(payment.student_id) || []), payment]);
  }
  const overdue = new Set<string>();
  for (const payment of payments) {
    const status = String(payment.status);
    const late = status === "OVERDUE" || (status === "PENDING" && !!payment.due_date && payment.due_date < today);
    if (!late) continue;
    const replaced = (paidByStudent.get(payment.student_id) || []).some((paid) =>
      (paid.created_at || "") > (payment.created_at || "") && settlesSameObligation(payment, paid));
    if (!replaced) overdue.add(payment.student_id);
  }
  return overdue;
}

function contractExpired(s: StudentSignals) {
  return typeof s.contractEndsInDays === "number" && s.contractEndsInDays < 0;
}

function renewalDays(s: StudentSignals) {
  return "contractEndsInDays" in s ? s.contractEndsInDays : s.cycleEndsInDays;
}

/**
 * Deriva o status canônico a partir dos sinais. Ordem de prioridade pensada para o
 * painel do professor: bloqueios de cadastro primeiro, depois risco/renovação, depois ativo.
 */
export function deriveStudentStatus(s: StudentSignals, policy: RiskPolicy = DEFAULT_COMPANY_PRODUCT_SETTINGS.experience): StudentStatus {
  if (s.baseStatus === "inactive") return "inativo";
  if (s.baseStatus === "interested") return "lead";

  if (!s.hasAnamnesis) return "anamnese_pendente";
  if (!s.hasAssessment) return "avaliacao_pendente";
  // Contrato vencido: o próximo passo é renovar, não prescrever sem contrato vigente.
  if (contractExpired(s)) return "renovacao";
  if (!s.hasActiveWorkout) return "aguardando_prescricao";

  // Já ativo — checa sinais de risco / renovação.
  if (s.baseStatus === "awaiting_renewal") return "renovacao";
  const renewalInDays = renewalDays(s);
  if (typeof renewalInDays === "number" && renewalInDays <= 0) return "renovacao";

  if (s.paymentOverdue) return "risco";
  if (typeof s.daysSinceLastTraining === "number" && s.daysSinceLastTraining >= policy.risk_no_workout_days) return "risco";
  if (typeof renewalInDays === "number" && renewalInDays <= policy.renewal_notice_days) return "renovacao";

  return "ativo";
}

/** Lista os motivos que levaram ao status de risco/renovação (para o dashboard de evasão). */
export function riskReasons(s: StudentSignals, policy: RiskPolicy = DEFAULT_COMPANY_PRODUCT_SETTINGS.experience): string[] {
  const reasons: string[] = [];
  if (s.paymentOverdue) reasons.push("Pagamento em atraso");
  if (typeof s.daysSinceLastTraining === "number" && s.daysSinceLastTraining >= policy.risk_no_workout_days)
    reasons.push(`Sem treinar há ${s.daysSinceLastTraining} dias`);
  if (typeof s.contractEndsInDays === "number" && s.contractEndsInDays <= policy.renewal_notice_days)
    reasons.push(s.contractEndsInDays < 0 ? `Contrato vencido há ${-s.contractEndsInDays} ${s.contractEndsInDays === -1 ? "dia" : "dias"}` : s.contractEndsInDays === 0 ? "Contrato vence hoje" : `Contrato vence em ${s.contractEndsInDays} dias`);
  if (typeof s.cycleEndsInDays === "number" && s.cycleEndsInDays <= policy.renewal_notice_days)
    reasons.push(s.cycleEndsInDays <= 0 ? "Ciclo vencido" : `Ciclo vence em ${s.cycleEndsInDays} dias`);
  if (!s.hasActiveWorkout && !contractExpired(s)) reasons.push("Sem treino ativo");
  return reasons;
}
