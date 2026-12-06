import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type DashboardFeedbackOrigin = {
  feedback_id: string;

  has_original: boolean;
  needs_adjustment: boolean;
  reviewed_at: string | null;
  reaction_attempted_at: string | null;
};

// The new table is deliberately scoped to this contract until the generated
// Supabase client types are refreshed by the integration owner.
export async function readDashboardFeedbackOrigins(companyId: string, feedbackIds: string[]) {
  const client = supabase as unknown as SupabaseClient;
  const { data, error } = await client.from("workout_feedback_whatsapp_origins")
    .select("feedback_id, has_original, needs_adjustment, reviewed_at, reaction_attempted_at")
    .eq("company_id", companyId).in("feedback_id", feedbackIds);
  if (error) throw error;
  return (data ?? []) as DashboardFeedbackOrigin[];
}

export async function dashboardFeedbackAction(
  action: "workout-feedback-origin" | "acknowledge-workout-feedback",
  companyId: string,
  dashboardFeedbackId: string,
) {
  const { data, error } = await supabase.functions.invoke("whatsapp-manager", {
    body: { action, companyId, dashboardFeedbackId },
  });
  if (error) {
    const payload = await error.context?.json?.().catch(() => null);
    throw new Error(payload?.error || "Não foi possível confirmar a ação do feedback.");
  }
  return data;
}

export type DashboardFeedbackResolution = {
  feedback_id: string; company_id: string; student_id: string;
  resolved_at: string; resolved_by: string; resolution_note: string;
};

export async function readDashboardFeedbackResolutions(companyId: string, feedbackIds: string[]) {
  const client = supabase as unknown as SupabaseClient;
  const { data, error } = await client.from("workout_feedback_resolutions")
    .select("feedback_id, company_id, student_id, resolved_at, resolved_by, resolution_note")
    .eq("company_id", companyId).in("feedback_id", feedbackIds);
  if (error) throw error;
  return (data ?? []) as DashboardFeedbackResolution[];
}

export function feedbackNeedsAdjustment(row: { pain_areas?: unknown; needs_adjustment?: boolean }, origin?: DashboardFeedbackOrigin) {
  return !!row.needs_adjustment || !!origin?.needs_adjustment || (Array.isArray(row.pain_areas) && row.pain_areas.length > 0);
}

export function feedbackIsPending(
  row: { trainer_replied_at?: string | null; pain_areas?: unknown },
  origin?: DashboardFeedbackOrigin, resolution?: DashboardFeedbackResolution,
) {
  if (origin?.reviewed_at || resolution?.resolved_at) return false;
  return feedbackNeedsAdjustment(row, origin) || !row.trainer_replied_at;
}

export function validResolutionNote(note: string) {
  const trimmed = note.trim();
  return trimmed.length >= 15 && trimmed.length <= 1500 && /\p{L}/u.test(trimmed);
}

// Bounded contract until integration regenerates the native Supabase types.
export async function resolveDashboardFeedback(companyId: string, feedbackId: string, studentId: string, note: string) {
  if (!validResolutionNote(note)) throw new Error("Descreva a providência tomada (15 a 1500 caracteres).");
  const client = supabase as unknown as {
    rpc(name: "resolve_workout_feedback", args: {
      _company_id: string; _feedback_id: string; _resolution_note: string; _training_reviewed: boolean;
    }): PromiseLike<{ data: DashboardFeedbackResolution | null; error: { message: string } | null }>;
  };
  const { data, error } = await client.rpc("resolve_workout_feedback", {
    _company_id: companyId, _feedback_id: feedbackId, _resolution_note: note.trim(), _training_reviewed: true,
  });
  if (error) throw new Error(error.message);
  if (!data || data.feedback_id !== feedbackId || data.company_id !== companyId || data.student_id !== studentId
    || !data.resolved_at || !Number.isFinite(Date.parse(data.resolved_at)) || !data.resolved_by
    || !validResolutionNote(data.resolution_note ?? "")) {
    throw new Error("Resolução ainda não confirmada. O ajuste continua pendente; consulte novamente antes de tentar.");
  }
  return data;
}

export type PendingDashboardFeedback = {
  id: string; student_id: string; workout_title: string | null; created_at: string;
  pain_areas: unknown; needs_adjustment: boolean; trainer_replied_at: string | null; students: { full_name: string | null } | null;
};

export async function readPendingDashboardFeedback(companyId: string, studentIds: string[] | undefined, offset: number, limit: number) {
  const client = supabase as unknown as {
    rpc(name: "pending_workout_feedback", args: {
      _company_id: string; _student_ids: string[] | null; _offset: number; _limit: number;
    }): PromiseLike<{ data: PendingDashboardFeedback[] | null; error: { message: string } | null }>;
  };
  return client.rpc("pending_workout_feedback", {
    _company_id: companyId, _student_ids: studentIds ?? null, _offset: offset, _limit: limit,
  });
}
