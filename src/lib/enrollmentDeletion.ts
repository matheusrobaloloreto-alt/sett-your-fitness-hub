// Por que uma matrícula não pode ser excluída (mesmas regras do trigger
// zz_guard_enrollment_delete_with_history no banco, na parte que a tela consegue ver).

type DeletableEnrollment = { id: string; payment_status?: string | null; payment_date?: string | null };
type LinkedCycle = { enrollment_id: string | null; status: string };

function formatDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-");
  return year && month && day ? `${day}/${month}/${year}` : value;
}

export function enrollmentDeletionBlockers(enrollment: DeletableEnrollment, cycles: LinkedCycle[]): string[] {
  const blockers: string[] = [];
  if (enrollment.payment_date) blockers.push(`Pagamento registrado em ${formatDate(enrollment.payment_date)}`);
  else if (String(enrollment.payment_status ?? "").toLowerCase() === "paid") blockers.push("Pagamento confirmado");
  const linked = cycles.filter((cycle) => cycle.enrollment_id === enrollment.id);
  if (linked.length > 0) {
    const completed = linked.filter((cycle) => cycle.status === "completed").length;
    const active = linked.filter((cycle) => cycle.status === "active").length;
    const details = [completed && `${completed} concluído${completed > 1 ? "s" : ""}`, active && `${active} em andamento`].filter(Boolean);
    blockers.push(`${linked.length} ciclo${linked.length > 1 ? "s" : ""} de treino${details.length ? ` (${details.join(", ")})` : ""}`);
  }
  return blockers;
}
