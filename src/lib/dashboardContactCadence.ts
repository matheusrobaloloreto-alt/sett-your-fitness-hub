/** The RPC owns eligibility/deadlines; these helpers only partition its pending rows. */
export type OperationalCadenceRow = {
  chat_id: string;
  contact_name: string | null;
  student_id: string | null;
  student_name: string | null;
  student_status: string | null;
  first_unanswered_at: string | null;
  last_team_message_at: string | null;
  chat_created_at: string | null;
  unanswered: boolean;
  without_team_message: boolean;
};

export type CadenceReason = "all" | "unanswered" | "without_team_message";
export type CadenceAudience = "students" | "unlinked";
export type CadenceAge = "recent" | "old";
export const CADENCE_HISTORY_DAYS = 90;

export function getCadenceReason(row: OperationalCadenceRow): Exclude<CadenceReason, "all"> | null {
  return row.unanswered ? "unanswered" : row.without_team_message ? "without_team_message" : null;
}

/** Unknown/malformed dates remain unknown rather than borrowing the other reason's clock. */
export function getCadencePendingAt(row: OperationalCadenceRow, reason: CadenceReason = "all"): number | null {
  const selectedReason = reason === "all" ? getCadenceReason(row) : reason;
  const date = selectedReason === "unanswered" ? row.first_unanswered_at
    : selectedReason === "without_team_message"
      ? row.last_team_message_at ?? row.chat_created_at ?? row.first_unanswered_at : null;
  const timestamp = date ? Date.parse(date) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function selectContactCadenceRows(rows: readonly OperationalCadenceRow[], {
  reason = "all", audience = "students", age = "recent", now = Date.now(),
}: { reason?: CadenceReason; audience?: CadenceAudience; age?: CadenceAge; now?: number } = {}): OperationalCadenceRow[] {
  const cutoff = now - CADENCE_HISTORY_DAYS * 86_400_000;
  return rows.filter(row => {
    const pendingReason = getCadenceReason(row);
    if (!pendingReason || (reason !== "all" && !row[reason])) return false;
    if (Boolean(row.student_id) !== (audience === "students")) return false;
    const timestamp = getCadencePendingAt(row, reason);
    // Undated pending items are visible in the default queue, never silently dropped.
    return age === "old" ? timestamp !== null && timestamp <= cutoff : timestamp === null || timestamp > cutoff;
  }).sort((a, b) => {
    const left = getCadencePendingAt(a, reason) ?? Infinity;
    const right = getCadencePendingAt(b, reason) ?? Infinity;
    return (left === right ? 0 : left < right ? -1 : 1) || a.chat_id.localeCompare(b.chat_id);
  });
}

export function cadenceStudentStatusLabel(status: string | null | undefined): string {
  if (!status) return "Não informado";
  const labels: Record<string, string> = {
    active: "Ativo", inactive: "Inativo", interested: "Interessado",
    awaiting_renewal: "Aguardando renovação", awaiting_training: "Aguardando treino",
    suspended: "Suspenso", pending: "Pendente",
  };
  return labels[status] ?? status;
}
