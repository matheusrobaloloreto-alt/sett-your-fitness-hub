import { describe, expect, it, vi } from "vitest";
import { buildWorkoutRows } from "./publishStrengthPlan";
import { calculateWeeklyMuscleVolume, plannedVolumeCycleWeek } from "./workoutVolume";
import { resolveWorkoutForCycleWeek } from "./weeklyStrengthPeriodization";
import { summarizeRealizedTraining } from "./realizedTraining";
import { resolveStudioAnamnesis } from "./preRegistrationData";

// Synthetic integration of production helpers. This deliberately does not claim
// five-screen rendering, a live RPC, or hosted database acceptance.
describe("volume/anamnesis cross-consumer seams", () => {
  it("preserves selected week through publication, saved revision and portal resolution while keeping execution historical", () => {
    const scope = { studentId: "synthetic-student", companyId: "synthetic-company" };
    const cycle = { id: "synthetic-cycle", start: "2026-11-02", end: "2026-12-13" };
    const plan = { workouts: [{ name: "A", exercises: [{
      exercise_id: "synthetic-row", exercise_name: "Remada", muscle_group: "Dorsal",
      sets: 2, reps: "10", rest_seconds: 60,
      weekly_prescription: [1, 2].map(week => ({ week, sets: week === 1 ? 2 : 5,
        reps: "10", rest_seconds: 60, block: "base", rir: "3", tempo: "2010", instruction: "Controle" })),
    }] }] };
    const original = JSON.stringify(plan);
    const rows = buildWorkoutRows(plan, cycle.id, scope.companyId);
    const revision = JSON.parse(JSON.stringify(rows));
    const selected = plannedVolumeCycleWeek(cycle.start, cycle.end, "2026-11-09").week;
    expect(selected).toBe(2);
    const config = { targets: [], muscleGroups: [] };
    const profile = calculateWeeklyMuscleVolume({ ...config, workouts: revision, week: selected });
    const portalRows = revision.map((row: (typeof rows)[number]) =>
      resolveWorkoutForCycleWeek(row, cycle.start, 6, new Date("2026-11-09T12:00:00"))!);
    expect(portalRows[0].exercises[0].sets).toBe("5");
    expect(calculateWeeklyMuscleVolume({ ...config, workouts: portalRows }).volume).toEqual(profile.volume);
    expect(profile.volume).toEqual({ Dorsal: 5 });
    // A later revision changes planned volume, never the historical execution snapshot.
    const nextRevision = JSON.parse(JSON.stringify(revision));
    nextRevision[0].exercises[0].weekly_prescription[1].sets = 7;
    expect(calculateWeeklyMuscleVolume({ ...config, workouts: nextRevision, week: selected }).volume).toEqual({ Dorsal: 7 });
    const sessions = [{ id: "session-r1", workout_id: "workout-r1", status: "completed",
      session_date: "2026-11-09", duration_seconds: 120, total_volume: 200, total_sets_completed: 2,
      exercises_summary: [{ muscleGroup: "Dorsal", sets: [{ weight: 10, reps: 10 }, { weight: 10, reps: 10 }] }] }];
    expect(summarizeRealizedTraining({ ...scope, start: "2026-11-09", end: "2026-11-15", sessions, logs: [] }).muscles)
      .toEqual([{ group: "Dorsal", sets: 2, sessions: 1 }]);
    expect(JSON.stringify(plan)).toBe(original);
    expect(revision[0].exercises[0].weekly_prescription[1].sets).toBe(5);
  });

  it("re-reads a new same-tenant anamnesis between review and generation without mutating canonical data or accepting a foreign response", async () => {
    const scope = { studentId: "synthetic-student", companyId: "synthetic-company" };
    const canonical = { id: "base", student_id: scope.studentId, company_id: scope.companyId,
      objective: "saude", sleep_quality: 0, has_kitchen: false };
    let history: Record<string, unknown>[] = [];
    const reads: Array<[string, unknown]> = [];
    const db = { from(table: string) {
      const query = {
        select: vi.fn(() => query),
        eq: vi.fn((key: string, value: unknown) => { reads.push([key, value]); return query; }),
        order: vi.fn(() => query),
        maybeSingle: vi.fn(async () => ({ data: canonical, error: null })),
        range: vi.fn(async () => ({ data: history, error: null })),
      };
      if (!["student_anamneses", "intercycle_anamneses"].includes(table)) throw Error(table);
      return query;
    } };
    const before = await resolveStudioAnamnesis({ ...scope, db });
    history = [{ id: "new", student_id: scope.studentId, company_id: scope.companyId,
      sensitive_consent: true, submitted_at: "2026-11-09T12:00:00Z", goals_continue: false,
      new_goals: "Força", availability_changed: true, session_duration_minutes: 35,
      pain_present: true, pain_location: "joelho", pain_eva: 0 },
    { id: "foreign", student_id: scope.studentId, company_id: "foreign",
      sensitive_consent: true, submitted_at: "2026-11-10T12:00:00Z", goals_continue: false, new_goals: "performance" }];
    const after = await resolveStudioAnamnesis({ ...scope, db });
    expect(before).toMatchObject({ objective: "saude" });
    expect(after).toMatchObject({ objective: "forca", sleep_quality: 0, has_kitchen: false,
      session_duration_min: 35, intercycle_update: { pain_eva: 0 } });
    expect(canonical.objective).toBe("saude");
    expect(reads).toContainEqual(["student_id", scope.studentId]);
    expect(reads).toContainEqual(["company_id", scope.companyId]);
  });
});
