import { describe, expect, it, vi } from "vitest";
import { buildCardioPlanPatch, captureGeneratedCardioPlan, saveCardioPlanDraft } from "@/lib/cardioPlanPersistence";

const plan = {
  plan_name: "Base 10 km",
  sport: "corrida",
  goal: "Completar 10 km",
  duration_weeks: 6,
  model: "polarizado",
  weeks: [{ week_number: 1, focus: "Base", sessions: [] }],
  fc_zones: { z1: { min: 110, max: 120 } },
  safety_check: { restrictions: [] },
  general_tips: "Ritmo confortável",
  warnings: ["Revisar dor"],
  complementary_strength: ["Panturrilha"],
  nutrition_alert: "Hidratar",
  ignored_field: "não persistir",
};

describe("cardio plan persistence", () => {
  it("retains the persisted row id together with the generated draft", () => {
    const state = captureGeneratedCardioPlan({ plans: {}, planIds: {} }, "corrida", {
      id: "plan-1",
      plan,
    });

    expect(state.planIds.corrida).toBe("plan-1");
    expect(state.plans.corrida).toBe(plan);
  });

  it("keeps only the editable running_plans columns", () => {
    expect(buildCardioPlanPatch(plan)).toEqual({
      plan_name: "Base 10 km",
      sport: "corrida",
      goal: "Completar 10 km",
      duration_weeks: 6,
      model: "polarizado",
      weeks: plan.weeks,
      fc_zones: plan.fc_zones,
      safety_check: plan.safety_check,
      general_tips: "Ritmo confortável",
      warnings: ["Revisar dor"],
      complementary_strength: ["Panturrilha"],
      nutrition_alert: "Hidratar",
    });
  });

  it("updates by plan, student and company and fails closed when no row matches", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "Plano não encontrado." } });

    await expect(saveCardioPlanDraft({ rpc } as never, {
      planId: "plan-1",
      studentId: "student-1",
      companyId: "company-1",
      plan,
    })).rejects.toThrow("não encontrado");

    expect(rpc).toHaveBeenCalledWith("update_running_plan_draft", {
      _plan_id: "plan-1",
      _student_id: "student-1",
      _company_id: "company-1",
      _plan: buildCardioPlanPatch(plan),
    });
  });
});
