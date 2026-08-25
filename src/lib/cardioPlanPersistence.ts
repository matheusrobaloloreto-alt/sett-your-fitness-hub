const EDITABLE_RUNNING_PLAN_COLUMNS = [
  "plan_name",
  "sport",
  "goal",
  "duration_weeks",
  "model",
  "weeks",
  "fc_zones",
  "safety_check",
  "general_tips",
  "warnings",
  "complementary_strength",
  "nutrition_alert",
] as const;

type EditableRunningPlanColumn = typeof EDITABLE_RUNNING_PLAN_COLUMNS[number];
type CardioPlanDraft = Record<string, unknown>;
export type CardioModality = "corrida" | "natacao" | "ciclismo";

type GeneratedCardioState = {
  plans: Partial<Record<CardioModality, CardioPlanDraft>>;
  planIds: Partial<Record<CardioModality, string>>;
};

export function captureGeneratedCardioPlan(
  state: GeneratedCardioState,
  modality: CardioModality,
  response: { id?: string | null; plan?: CardioPlanDraft | null },
): GeneratedCardioState {
  if (!response.id || !response.plan) throw new Error(`A prescrição de ${modality} foi gerada sem ID persistido.`);
  return {
    plans: { ...state.plans, [modality]: response.plan },
    planIds: { ...state.planIds, [modality]: response.id },
  };
}

export function buildCardioPlanPatch(plan: CardioPlanDraft): Partial<Record<EditableRunningPlanColumn, unknown>> {
  return EDITABLE_RUNNING_PLAN_COLUMNS.reduce<Partial<Record<EditableRunningPlanColumn, unknown>>>((patch, column) => {
    if (Object.prototype.hasOwnProperty.call(plan, column)) patch[column] = plan[column];
    return patch;
  }, {});
}

type CardioPlanSaveInput = {
  planId: string;
  studentId: string;
  companyId: string;
  plan: CardioPlanDraft;
};

type RunningPlanDatabase = {
  rpc: (
    functionName: "update_running_plan_draft",
    args: { _plan_id: string; _student_id: string; _company_id: string; _plan: Record<string, unknown> },
  ) => Promise<{ data: string | null; error: { message?: string } | null }>;
};

export async function saveCardioPlanDraft(db: RunningPlanDatabase, input: CardioPlanSaveInput) {
  if (!input.planId || !input.studentId || !input.companyId) {
    throw new Error("Plano, aluno e empresa são obrigatórios para salvar.");
  }

  const { data, error } = await db.rpc("update_running_plan_draft", {
    _plan_id: input.planId,
    _student_id: input.studentId,
    _company_id: input.companyId,
    _plan: buildCardioPlanPatch(input.plan) as Record<string, unknown>,
  });

  if (error) throw new Error(error.message || "Falha ao salvar a prescrição aeróbica.");
  if (!data) throw new Error("O plano não foi encontrado para este aluno e empresa.");
  return data;
}
