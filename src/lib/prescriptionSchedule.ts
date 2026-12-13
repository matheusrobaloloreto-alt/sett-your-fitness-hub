import { compareIds, renewalTimestamp } from './enrollmentOrder';
import { coversScheduleDay, cycleMatchesContext, enrollmentTerm, hasCurrentDigitalPrescription, hasPrescriptionHistory, isSupersededCycle, scheduleDay, type ScheduleContext } from './prescriptionCoverage';

export { isSupersededCycle };
export type PrescriptionScheduleMode = "single" | "remaining";

export interface PrescriptionScheduleCycle {
  id: string;
  enrollment_id: string | null;
  student_id?: string | null;
  company_id?: string | null;
  cycle_number: number;
  start_date: string;
  end_date: string;
  status: string;
  superseded_by_cycle_id?: string | null;
  superseded_at?: string | null;
  delivery_status?: string | null;
  prescription_cleared_at?: string | null;
  prescription_cleared_event_id?: string | null;
  prescription_cleared_signature?: string | null;
  has_workouts?: boolean;
  has_bundle?: boolean;
  has_usable_workouts?: boolean;
  has_history?: boolean;
  prescribed_offline_at?: string | null;
  prescribed_offline_by?: string | null;
  prescribed_offline_note?: string | null;
  bundle_id?: string | null;
  anamnese_id?: string | null;
  notes?: string | null;
  objective?: string | null;
  workouts?: unknown;
  sequence_phase?: string | null;
  sequence_number?: number | null;
}

export interface PrescriptionEnrollment {
  id: string;
  status: string;
  created_at?: string | null;
  carried_over_cycle_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  training_start_date?: string | null;
  student_id?: string | null;
  company_id?: string | null;
}

export interface PrescriptionHistoryRow {
  training_cycle_id?: string | null;
}

export type LongitudinalPhase = "base" | "acumulacao" | "intensificacao" | "consolidacao";

const DAY_MS = 86_400_000;

export function isPrescriptionClearedCycle(
  cycle: Pick<PrescriptionScheduleCycle, "prescription_cleared_at">,
): boolean {
  return Boolean(cycle.prescription_cleared_at);
}

export function hasActivePrescriptionContent(
  cycle: Pick<PrescriptionScheduleCycle, "prescription_cleared_at" | "has_workouts" | "has_bundle" | "prescribed_offline_at" | "prescribed_offline_by" | "prescribed_offline_note">,
): boolean {
  return !isPrescriptionClearedCycle(cycle) && Boolean(cycle.has_workouts || cycle.has_bundle || cycle.prescribed_offline_at || cycle.prescribed_offline_by || cycle.prescribed_offline_note?.trim());
}

function sortChronologically<T extends Pick<PrescriptionScheduleCycle, "start_date" | "cycle_number">>(
  left: T,
  right: T,
): number {
  return scheduleDay(left.start_date) - scheduleDay(right.start_date)
    || left.cycle_number - right.cycle_number;
}

export function isCycleCurrent(
  cycle: Pick<PrescriptionScheduleCycle, "start_date" | "end_date">,
  today = new Date(),
): boolean {
  return coversScheduleDay(cycle, scheduleDay(today));
}

export function isCycleFuture(cycle: PrescriptionScheduleCycle, today = new Date()): boolean {
  return scheduleDay(cycle.start_date) > scheduleDay(today);
}

export function daysUntilCycleEnd(cycle: PrescriptionScheduleCycle, today = new Date()): number {
  return Math.ceil((scheduleDay(cycle.end_date) - scheduleDay(today)) / DAY_MS);
}

/**
 * Re-publicações antigas podem deixar períodos sobrepostos. Para cada matrícula,
 * prioriza o ciclo marcado como ativo, depois o vigente materializado e, em
 * empate, o ciclo de maior número.
 */
export function selectCurrentCyclePerEnrollment(
  cycles: PrescriptionScheduleCycle[],
  today = new Date(),
): PrescriptionScheduleCycle[] {
  const grouped = new Map<string, PrescriptionScheduleCycle[]>();

  cycles.filter((cycle) => !isSupersededCycle(cycle) && isCycleCurrent(cycle, today)).forEach((cycle) => {
    const key = cycle.enrollment_id || cycle.id;
    const group = grouped.get(key) || [];
    group.push(cycle);
    grouped.set(key, group);
  });

  return Array.from(grouped.values()).map((group) => [...group].sort((a, b) => {
    const aPrepared = hasActivePrescriptionContent(a);
    const bPrepared = hasActivePrescriptionContent(b);
    if (aPrepared !== bPrepared) return Number(bPrepared) - Number(aPrepared);
    const aActive = a.status === "active";
    const bActive = b.status === "active";
    if (aActive !== bActive) return Number(bActive) - Number(aActive);
    if (a.cycle_number !== b.cycle_number) return b.cycle_number - a.cycle_number;
    return scheduleDay(b.start_date) - scheduleDay(a.start_date);
  })[0]);
}

/**
 * Fonte única para o ciclo que deve ser aberto nas telas do professor e aluno.
 * Conteúdo materializado vence um ciclo apenas marcado como ativo mas vazio;
 * ciclos futuros nunca vazam antes da vigência.
 */
export function selectPreferredVisibleCycle<T extends {
  id: string;
  cycle_number: number;
  start_date: string;
  end_date: string;
  status: string;
  has_workouts?: boolean;
  has_bundle?: boolean;
  superseded_at?: string | null;
  superseded_by_cycle_id?: string | null;
  prescription_cleared_at?: string | null;
}>(cycles: T[], today = new Date()): T | null {
  const prepared = (cycle: T) => hasActivePrescriptionContent(cycle);
  const started = (cycle: T) => scheduleDay(cycle.start_date) <= scheduleDay(today);
  const rank = (left: T, right: T) => {
    const statusDifference = Number(right.status === "active") - Number(left.status === "active");
    if (statusDifference !== 0) return statusDifference;
    if (left.cycle_number !== right.cycle_number) return right.cycle_number - left.cycle_number;
    return scheduleDay(right.start_date) - scheduleDay(left.start_date);
  };

  const visible = cycles.filter((cycle) => !isSupersededCycle(cycle));
  return visible.filter((cycle) => isCycleCurrent(cycle, today) && prepared(cycle)).sort(rank)[0]
    ?? visible.filter((cycle) => isCycleCurrent(cycle, today)).sort(rank)[0]
    ?? visible.filter((cycle) => started(cycle) && prepared(cycle)).sort((left, right) =>
      scheduleDay(right.start_date) - scheduleDay(left.start_date) || rank(left, right)
    )[0]
    ?? null;
}

/**
 * Ciclos importados legados chegaram a ser anexados com datas um dia maiores
 * que o ciclo original. No perfil, colapsa somente sobreposições quase totais
 * da mesma matrícula; os registros continuam preservados no banco/auditoria.
 */
export function collapseOverlappingCyclesForDisplay<T extends PrescriptionScheduleCycle>(cycles: T[]): T[] {
  const overlapRatio = (left: T, right: T) => {
    if ((left.enrollment_id || "") !== (right.enrollment_id || "")) return 0;
    const leftStart = scheduleDay(left.start_date);
    const leftEnd = scheduleDay(left.end_date);
    const rightStart = scheduleDay(right.start_date);
    const rightEnd = scheduleDay(right.end_date);
    const intersection = Math.max(0, Math.min(leftEnd, rightEnd) - Math.max(leftStart, rightStart) + DAY_MS);
    const shorter = Math.min(leftEnd - leftStart + DAY_MS, rightEnd - rightStart + DAY_MS);
    return shorter > 0 ? intersection / shorter : 0;
  };
  const preferred = (left: T, right: T) => {
    const leftPrepared = hasActivePrescriptionContent(left);
    const rightPrepared = hasActivePrescriptionContent(right);
    if (leftPrepared !== rightPrepared) return rightPrepared ? right : left;
    if ((left.status === "active") !== (right.status === "active")) return right.status === "active" ? right : left;
    return right.cycle_number > left.cycle_number ? right : left;
  };
  const durationDays = (cycle: T) =>
    Math.max(1, Math.round((scheduleDay(cycle.end_date) - scheduleDay(cycle.start_date)) / DAY_MS) + 1);
  const canonicalSchedule = (left: T, right: T) => {
    const leftReasonable = durationDays(left) <= 16 * 7;
    const rightReasonable = durationDays(right) <= 16 * 7;
    if (leftReasonable !== rightReasonable) return leftReasonable ? left : right;
    if (left.cycle_number !== right.cycle_number) return left.cycle_number < right.cycle_number ? left : right;
    return scheduleDay(left.end_date) <= scheduleDay(right.end_date) ? left : right;
  };
  const mergeForDisplay = (left: T, right: T): T => {
    const content = preferred(left, right);
    const schedule = canonicalSchedule(left, right);
    if (content.id === schedule.id) return content;
    return {
      ...content,
      enrollment_id: schedule.enrollment_id,
      cycle_number: schedule.cycle_number,
      start_date: schedule.start_date,
      end_date: schedule.end_date,
      status: schedule.status,
    };
  };

  const selected: T[] = [];
  for (const cycle of [...cycles].filter((item) => !isSupersededCycle(item)).sort((a, b) => scheduleDay(a.start_date) - scheduleDay(b.start_date))) {
    const duplicateIndex = selected.findIndex((candidate) => overlapRatio(candidate, cycle) >= 0.8);
    if (duplicateIndex === -1) selected.push(cycle);
    else selected[duplicateIndex] = mergeForDisplay(selected[duplicateIndex], cycle);
  }
  return selected.sort((a, b) => scheduleDay(a.start_date) - scheduleDay(b.start_date));
}

/**
 * Mantém a ficha principal dentro da duração nominal de um plano. Matrículas
 * legadas podem conservar ciclos históricos e renovações no banco; a tela
 * mostra apenas o bloco contratual que contém o ciclo ativo. Isso é uma regra
 * de apresentação e nunca altera vigência, datas ou histórico.
 */
export function selectCurrentPlanCycleWindow<T extends PrescriptionScheduleCycle>(
  cycles: T[],
  planDurationDays: number,
  cycleDurationDays = 42,
  context?: ScheduleContext,
): T[] {
  if (context) {
    const term = enrollmentTerm(context.enrollment, planDurationDays);
    if (!term) return [];
    return cycles.filter(cycle => cycleMatchesContext(cycle, context) && !isSupersededCycle(cycle)
      && scheduleDay(cycle.start_date) <= term.end && scheduleDay(cycle.end_date) >= term.start)
      .sort(sortChronologically);
  }
  const visible = collapseOverlappingCyclesForDisplay(cycles);
  if (!visible.length) return [];

  const windowSize = Math.max(1, Math.ceil(
    Math.max(1, planDurationDays) / Math.max(1, cycleDurationDays),
  ));
  if (visible.length <= windowSize) return visible;

  const activeIndex = visible.findIndex((item) => item.status === "active");
  let lastMaterializedIndex = 0;
  for (let index = visible.length - 1; index >= 0; index -= 1) {
    if (hasActivePrescriptionContent(visible[index])) {
      lastMaterializedIndex = index;
      break;
    }
  }
  const anchorIndex = activeIndex >= 0
    ? activeIndex
    : lastMaterializedIndex;
  const windowStart = Math.floor(anchorIndex / windowSize) * windowSize;
  return visible.slice(windowStart, windowStart + windowSize);
}

/**
 * Mantém os slots da janela atual e acrescenta todo ciclo que contém conteúdo
 * real. Diferente da visão compacta, dois ciclos materializados sobrepostos
 * permanecem separados para que o professor nunca perca acesso ao histórico.
 */
export function selectCyclesForProgramHistory<T extends PrescriptionScheduleCycle>(
  cycles: T[],
  planDurationDays: number,
  cycleDurationDays = 42,
  context?: ScheduleContext,
): T[] {
  const visible = cycles.filter(cycle => (!context || cycleMatchesContext(cycle, context))
    && (!isSupersededCycle(cycle) || hasPrescriptionHistory(cycle)));
  const currentIds = new Set(
    selectCurrentPlanCycleWindow(visible, planDurationDays, cycleDurationDays, context)
      .map((cycle) => cycle.id),
  );

  return visible
    .filter((cycle) => currentIds.has(cycle.id) || hasPrescriptionHistory(cycle))
    .sort((left, right) => scheduleDay(left.start_date) - scheduleDay(right.start_date)
      || left.cycle_number - right.cycle_number);
}

/** Student execution continuity only; never certifies calendar coverage or extends a contract.
 * Materialized exercises (not delivery ACK/offline metadata) establish digital availability.
 * Later started stages replace earlier ones; an explicit clear is a barrier to fallback.
 */
export function selectStudentDigitalContinuity<T extends PrescriptionScheduleCycle>(
  cycles: T[],
  args: {
    enrollment: PrescriptionEnrollment;
    allowExpiredEnrollment?: boolean;
    expectedStudentId: string;
    expectedCompanyId: string;
    today?: Date;
  },
): T | null {
  const today = scheduleDay(args.today ?? new Date());
  const term = enrollmentTerm(args.enrollment);
  if (!term || !Number.isFinite(today) || today < term.start || (today > term.end && !args.allowExpiredEnrollment)
    || !['active', 'awaiting_training', 'awaiting_renewal'].includes(args.enrollment.status)
    || args.enrollment.student_id !== args.expectedStudentId
    || args.enrollment.company_id !== args.expectedCompanyId) return null;
  const ownedStarted = cycles.filter(cycle => cycleMatchesContext(cycle, args)
    && ['active', 'completed', 'pending'].includes(cycle.status) && !isSupersededCycle(cycle)
    && Number.isFinite(scheduleDay(cycle.start_date))
    && Number.isFinite(scheduleDay(cycle.end_date))
    && scheduleDay(cycle.end_date) >= scheduleDay(cycle.start_date)
    && scheduleDay(cycle.start_date) <= today);
  const currentPublications = ownedStarted.filter(cycle => coversScheduleDay(cycle, today) && hasCurrentDigitalPrescription(cycle));
  // Empty or offline slots can make the schedule ambiguous without competing
  // with a real digital publication.
  if (currentPublications.length > 1) return null;
  const candidates = ownedStarted.filter(cycle => cycle.status !== 'pending' && hasCurrentDigitalPrescription(cycle))
    .sort((a, b) => scheduleDay(b.start_date) - scheduleDay(a.start_date));
  const [currentPublication] = currentPublications;
  const latest = currentPublication ?? candidates[0];
  if (!latest) return null;
  const latestStart = scheduleDay(latest.start_date);
  // Equal-date imported duplicates are ambiguous; never choose by cycle number or id.
  if (!currentPublication && candidates[1] && scheduleDay(candidates[1].start_date) === latestStart) return null;
  if (ownedStarted.some(cycle => isPrescriptionClearedCycle(cycle)
    && scheduleDay(cycle.start_date) >= latestStart)) return null;
  return latest;
}

export function selectStudentWorkoutCycleWindow<T extends PrescriptionScheduleCycle>(
  currentEnrollmentCycles: T[],
  args: {
    carriedOverCycle?: T | null;
    expectedStudentId?: string | null;
    expectedCompanyId?: string | null;
    planDurationDays: number;
    cycleDurationDays?: number;
    today?: Date;
    enrollment?: PrescriptionEnrollment;
  },
): { cycles: T[]; preferredCycle: T | null } {
  const today = args.today ?? new Date();
  const cycleDurationDays = args.cycleDurationDays ?? 42;
  const currentCycles = currentEnrollmentCycles.filter((cycle) => !isSupersededCycle(cycle)
    && ['active', 'completed', 'pending'].includes(cycle.status));
  const currentWindow = selectCurrentPlanCycleWindow(
    currentCycles,
    args.planDurationDays,
    cycleDurationDays,
    args.enrollment ? { enrollment: args.enrollment, expectedStudentId: args.expectedStudentId, expectedCompanyId: args.expectedCompanyId, today } : undefined,
  );
  if (args.enrollment && currentWindow.filter(cycle => isCycleCurrent(cycle, today) && hasCurrentDigitalPrescription(cycle)).length > 1) {
    return { cycles: currentWindow, preferredCycle: null };
  }
  const currentById = new Set(currentWindow.map((cycle) => cycle.id));
  const started = (cycle: T) => scheduleDay(cycle.start_date) <= scheduleDay(today);
  const currentStarted = currentWindow.filter(started);
  const newestStartedFirst = (left: T, right: T) =>
    scheduleDay(right.start_date) - scheduleDay(left.start_date)
    || right.cycle_number - left.cycle_number;
  const currentCleared = currentStarted
    .filter(isPrescriptionClearedCycle)
    .sort(newestStartedFirst)[0]
    ?? null;
  const currentPublished = selectPreferredVisibleCycle(
    currentStarted.filter(hasCurrentDigitalPrescription),
    today,
  );
  const publishedIsNewerThanClear = Boolean(
    currentPublished
    && currentCleared
    && newestStartedFirst(currentPublished, currentCleared) < 0,
  );
  const carriedOverCycle = args.carriedOverCycle && !currentById.has(args.carriedOverCycle.id)
    ? args.carriedOverCycle
    : null;
  const matchesExpectedOwner = !carriedOverCycle || (
    (!args.expectedStudentId || carriedOverCycle.student_id === args.expectedStudentId)
    && (!args.expectedCompanyId || carriedOverCycle.company_id === args.expectedCompanyId)
  );
  const carriedOverEligible = Boolean(
    !currentCleared
    && !currentPublished
    && (
      carriedOverCycle
      && matchesExpectedOwner
      && !isSupersededCycle(carriedOverCycle)
      && !isCycleFuture(carriedOverCycle, today)
      && hasCurrentDigitalPrescription(carriedOverCycle)
    ),
  );

  const cycles = carriedOverEligible
    ? [...currentWindow, carriedOverCycle as T]
    : currentWindow;
  const preferredCycle = (publishedIsNewerThanClear ? currentPublished : null)
    ?? currentCleared
    ?? currentPublished
    ?? (carriedOverEligible ? carriedOverCycle as T : null)
    ?? selectPreferredVisibleCycle(currentWindow, today);

  return {
    cycles: [...cycles].sort((left, right) => scheduleDay(left.start_date) - scheduleDay(right.start_date)
      || left.cycle_number - right.cycle_number),
    preferredCycle,
  };
}

/**
 * Um aluno pode manter matrículas antigas para histórico. O Studio sempre deve
 * prescrever sobre uma única matrícula vigente, sem misturar ciclos legados.
 */
export function selectPrescriptionEnrollment<T extends PrescriptionEnrollment>(
  enrollments: T[],
  options: { today?: Date | string; expectedStudentId?: string | null; expectedCompanyId?: string | null; allowFuture?: boolean } = {},
): T | null {
  const statusPriority: Record<string, number> = {
    active: 0,
    awaiting_training: 1,
    awaiting_renewal: 2,
  };

  const today = scheduleDay(options.today ?? new Date());
  const rank = (enrollment: T) => {
    if (enrollment.start_date == null && enrollment.end_date == null && enrollment.training_start_date == null) return 2;
    const term = enrollmentTerm(enrollment);
    if (!term) return 4;
    if (today >= term.contractStart && today <= term.end) return 0;
    return today < term.contractStart && options.allowFuture ? 1 : 4;
  };
  return [...enrollments]
    .filter(enrollment => enrollment.status in statusPriority && rank(enrollment) < 4
      && (!options.expectedStudentId || enrollment.student_id === options.expectedStudentId)
      && (!options.expectedCompanyId || enrollment.company_id === options.expectedCompanyId))
    .sort((a, b) => {
      const dateDifference = rank(a) - rank(b);
      if (dateDifference) return dateDifference;
      const statusDifference = statusPriority[a.status] - statusPriority[b.status];
      if (statusDifference !== 0) return statusDifference;
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    })[0] ?? null;
}

function compareTimestamps(left: unknown, right: unknown) {
  const a = renewalTimestamp(left) ?? -1n;
  const b = renewalTimestamp(right) ?? -1n;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Matrícula a renovar quando todo contrato aberto do aluno já terminou. Devolve null se
 * houver contrato aberto sem fim definido, vigente ou futuro (já renovado). Com mais de um
 * vencido, usa a ordem do checkout (status, created_at desc, id desc), que recusa o link de
 * qualquer outra matrícula.
 */
export function selectExpiredEnrollment<T extends PrescriptionEnrollment>(enrollments: T[], today: string): T | null {
  const priority = ["active", "awaiting_training", "awaiting_renewal"];
  const open = enrollments.filter(enrollment => priority.includes(enrollment.status));
  if (!open.length || open.some(enrollment => !enrollment.end_date || enrollment.end_date.slice(0, 10) >= today)) return null;
  return [...open].sort((a, b) => priority.indexOf(a.status) - priority.indexOf(b.status)
    || compareTimestamps(b.created_at, a.created_at) || compareIds(b.id, a.id))[0];
}

/**
 * Ciclos legados podem ter sido recriados com números maiores e datas
 * sobrepostas. Mantém a ordem cronológica materializada e ignora qualquer
 * bloco que recomece antes do término do bloco anterior.
 */
export function selectSequentialScheduleCycles(
  cycles: PrescriptionScheduleCycle[],
): PrescriptionScheduleCycle[] {
  const ordered = [...cycles].filter((cycle) => !isSupersededCycle(cycle)).sort(sortChronologically);
  const selected: PrescriptionScheduleCycle[] = [];

  for (const cycle of ordered) {
    const previous = selected[selected.length - 1];
    if (!previous || scheduleDay(cycle.start_date) >= scheduleDay(previous.end_date)) {
      selected.push(cycle);
    }
  }

  return selected;
}

export function selectPreviousPrescriptionCycle(
  cycles: PrescriptionScheduleCycle[],
  target: PrescriptionScheduleCycle,
): PrescriptionScheduleCycle | null {
  const targetStart = scheduleDay(target.start_date);
  const targetEnrollmentId = target.enrollment_id || "";

  return [...cycles]
    .filter((cycle) =>
      !isSupersededCycle(cycle)
      && cycle.id !== target.id
      && (cycle.enrollment_id || "") === targetEnrollmentId
      && scheduleDay(cycle.start_date) < targetStart
    )
    .sort((left, right) => scheduleDay(right.start_date) - scheduleDay(left.start_date)
      || right.cycle_number - left.cycle_number)[0]
    ?? null;
}

export function isPrescriptionHistoryBeforeTarget(
  row: PrescriptionHistoryRow,
  target: PrescriptionScheduleCycle,
  cycles: PrescriptionScheduleCycle[],
): boolean {
  const linkedCycleId = row.training_cycle_id;
  if (!linkedCycleId) return false;

  const linkedCycle = cycles.find((cycle) => cycle.id === linkedCycleId && !isSupersededCycle(cycle));
  if (!linkedCycle) return false;
  if ((linkedCycle.enrollment_id || "") !== (target.enrollment_id || "")) return false;

  return scheduleDay(linkedCycle.start_date) < scheduleDay(target.start_date);
}

export function selectDefaultPrescriptionScheduleCycle(
  cycles: PrescriptionScheduleCycle[],
  today = new Date(),
): PrescriptionScheduleCycle | null {
  const ordered = [...cycles]
    .filter((cycle) => !isSupersededCycle(cycle))
    .sort(sortChronologically);
  const unprepared = (cycle: PrescriptionScheduleCycle) => !hasActivePrescriptionContent(cycle);
  const currentVisible = selectPreferredVisibleCycle(
    ordered.filter((cycle) => isCycleCurrent(cycle, today)),
    today,
  );

  return currentVisible
    || ordered.find((cycle) => isCycleFuture(cycle, today) && unprepared(cycle))
    || selectPreferredVisibleCycle(ordered, today)
    || ordered[0]
    || null;
}

export function scheduleSpanWeeks(cycles: PrescriptionScheduleCycle[]): number {
  const visible = cycles.filter((cycle) => !isSupersededCycle(cycle));
  if (!visible.length) return 0;
  const start = Math.min(...visible.map((cycle) => scheduleDay(cycle.start_date)));
  const end = Math.max(...visible.map((cycle) => scheduleDay(cycle.end_date)));
  return Math.max(1, Math.ceil((end - start + DAY_MS) / (7 * DAY_MS)));
}

export function longitudinalPhase(cycleNumber: number, sequence?: { sequence_phase?: string | null; sequence_number?: number | null } | number): LongitudinalPhase {
  // Array.map supplies its numeric index as the second argument to legacy callers.
  const context = typeof sequence === "object" ? sequence : undefined;
  if (context?.sequence_phase && ['base', 'acumulacao', 'intensificacao', 'consolidacao'].includes(context.sequence_phase)) return context.sequence_phase as LongitudinalPhase;
  const index = ((Math.max(1, context?.sequence_number ?? cycleNumber) - 1) % 4) + 1;
  if (index === 1) return "base";
  if (index === 2) return "acumulacao";
  if (index === 3) return "intensificacao";
  return "consolidacao";
}

export function selectPrescriptionTargets(args: {
  cycles: PrescriptionScheduleCycle[];
  mode: PrescriptionScheduleMode;
  selectedCycleId?: string | null;
  today?: Date;
  includeAlreadyPrepared?: boolean;
}): PrescriptionScheduleCycle[] {
  const today = args.today ?? new Date();
  const ordered = [...args.cycles]
    .filter((cycle) => !isSupersededCycle(cycle))
    .sort(sortChronologically);

  if (args.mode === "single") {
    const selected = ordered.find((cycle) => cycle.id === args.selectedCycleId);
    return selected ? [selected] : [];
  }

  return ordered.filter((cycle) => {
    if (!isCycleCurrent(cycle, today) && !isCycleFuture(cycle, today)) return false;
    if (args.includeAlreadyPrepared) return true;
    return !hasActivePrescriptionContent(cycle);
  });
}

export function describeLongitudinalPhase(phase: LongitudinalPhase): string {
  if (phase === "base") return "Base técnica e calibração do novo mesociclo";
  if (phase === "acumulacao") return "Acúmulo progressivo de volume com exercícios estáveis";
  if (phase === "intensificacao") return "Intensificação controlada sem perder a técnica";
  return "Consolidação, redução de fadiga e preparação da próxima evolução";
}
