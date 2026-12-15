import { atomicRegistration } from '../_shared/atomic-registration.ts';
import { normalizeWhatsAppPhoneKey } from '../_shared/whatsappIdentity.ts';
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { resolveAnamnesisDurations } from "../_shared/anamnesis-duration.ts";
import { assertTenantAccess, HttpError, isUuid } from "../_shared/tenant-auth.ts";
import { requireCompanyFeature } from "../_shared/company-feature-entitlements.ts";
import { companyOperationTransitionAllowed, type OperationalStage } from "../_shared/company-operation-transitions.ts";
import { preRegistrationFollowUpNotice } from "../_shared/pre-registration-confirmation.ts";
import { validatePreRegistrationSubmission } from "../_shared/pre-registration-validation.ts";
import { loadPublishedForm, prepareVersionedPreRegistration, type FormReadClient } from "../_shared/published-forms.ts";
import { countryAwareFiscalFields, fiscalRegistrationValidation, normalizeCountryCode, normalizeFiscalDocument, supportsAsaasBilling } from "../_shared/fiscal-registration.ts";
import {
  buildPreRegistrationConfirmationMessage,
  buildFiscalRegistrationMessage,
  buildPaymentLinkMessage,
  sendPreRegistrationConfirmation,
  sendFunnelWhatsAppMessage,
} from "../_shared/sales-funnel.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-pre-registration-canary, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const PRODUCTION_PROJECT_REF = "zshrcgbyhzxpnlccssyz";
const PROJECT_REF = (() => {
  try { return new URL(SUPABASE_URL).hostname.split(".")[0] || ""; } catch { return ""; }
})();
const APP_URL = (Deno.env.get("PUBLIC_APP_URL") || "https://www.settapp.com.br").replace(/\/+$/, "");
const supabase = createClient(
  SUPABASE_URL,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function constantTimeEqual(left: string, right: string) {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let mismatch = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    mismatch |= leftBytes[index] ^ rightBytes[index];
  }
  return mismatch === 0;
}

async function resolveCompany(slug: string | null) {
  if (!slug) return null;
  const { data, error } = await supabase
    .from("companies")
    .select("id, name, slug")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new HttpError(500, `Falha ao localizar empresa: ${error.message}`);
  return data;
}

async function resolvePreRegistrationCompany(body: Record<string, unknown>) {
  const slug = cleanText(body.slug);
  if (!slug) throw new HttpError(422, "Informe o link público da empresa.");

  const company = await resolveCompany(slug);
  if (!company) throw new HttpError(400, "Empresa inválida.");

  // O slug público é a fonte de tenant. companyId, quando presente, só protege
  // contra um cliente com contexto inconsistente; nunca decide o tenant.
  if (body.companyId != null && cleanText(body.companyId) !== company.id) {
    throw new HttpError(400, "Empresa inconsistente com o link público.");
  }

  return company;
}

async function getBranding(companyId: string) {
  const { data, error } = await supabase
    .from("platform_settings")
    .select("logo_url, platform_title, primary_color, background_color, card_color, text_color")
    .eq("company_id", companyId)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new HttpError(500, `Falha ao carregar identidade visual: ${error.message}`);
  return data ?? null;
}

const normalizeEmail = (value: unknown) =>
  typeof value === "string" ? value.trim().toLowerCase() : "";
const onlyDigits = (value: unknown) =>
  typeof value === "string" ? value.replace(/\D/g, "") : "";
const cleanText = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const escapeLikePattern = (value: string) => value.replace(/[\\%_]/g, "\\$&");

function cleanLongText(value: unknown, maxLength = 2000) {
  return String(value ?? "")
    .replace(/[^\x20-\x7E\u00C0-\u017F\n\r\t]/g, "")
    .slice(0, maxLength)
    .trim();
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolValue(value: unknown) {
  return value === true || value === "true" || value === "sim";
}

function asArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => cleanLongText(item, 120)).filter(Boolean);
  if (typeof value === "string") {
    return value.split(",").map((item) => cleanLongText(item, 120)).filter(Boolean);
  }
  return [];
}

function includesAny(values: string[], needles: string[]) {
  const source = values.join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return needles.some((needle) => source.includes(needle));
}

function buildClinicalText(body: Record<string, unknown>) {
  const clinical = [
    body.clin_cardiac === "sim" && "histórico cardíaco/pressão alta",
    body.clin_chest_pain === "sim" && "RELATA dor no peito/tontura/falta de ar ao esforço",
    body.clin_surgery === "sim" && `cirurgia recente (<6 meses)${body.clin_surgery_detail ? ": " + cleanLongText(body.clin_surgery_detail, 120) : ""}`,
    body.clin_pregnant === "gravida" && `GESTANTE${body.clin_pregnant_detail ? " (" + cleanLongText(body.clin_pregnant_detail, 120) + ")" : ""}`,
    body.clin_pregnant === "posparto" && `pós-parto recente${body.clin_pregnant_detail ? " (" + cleanLongText(body.clin_pregnant_detail, 120) + ")" : ""}`,
    body.clin_smoke === "sim" && "fumante",
    body.clin_acute === "sim" && "doença aguda/febre no momento",
    body.clin_other && cleanLongText(body.clin_other),
  ].filter(Boolean);
  const evaParts = ([
    ["tornozelo", body.eva_tornozelo],
    ["joelho", body.eva_joelho],
    ["quadril", body.eva_quadril],
    ["lombar", body.eva_lombar],
    ["ombro", body.eva_ombro],
  ] as [string, unknown][])
    .filter(([, value]) => Number(value) > 0)
    .map(([key, value]) => `${key} ${value}`);
  return [
    clinical.length ? `TRIAGEM CLÍNICA: ${clinical.join("; ")}` : "",
    evaParts.length ? `DOR ARTICULAR AGORA (EVA 0-10): ${evaParts.join(", ")}` : "",
  ].filter(Boolean).join(" | ");
}

function buildNutritionContext(body: Record<string, unknown>) {
  if (body.nutrition_context) return cleanLongText(body.nutrition_context, 4000);
  const routineLabels: Record<string, string> = { fixa: "fixos", varia: "variam um pouco", muda: "mudam bastante" };
  const fastedLabels: Record<string, string> = { nunca: "nunca", asvezes: "às vezes", sempre: "sempre" };
  const appetiteLabels: Record<string, string> = { faminto: "com bastante fome", normal: "normal", sem_fome: "sem fome", enjoo: "enjoo/não come" };
  const mealTimes = Array.from({ length: 7 }, (_, index) => {
    const value = body[`meal_t${index + 1}`];
    return value ? `${index + 1}ª ${cleanLongText(value, 20)}` : null;
  }).filter(Boolean);
  return [
    body.nutrition && `Relato alimentar: ${cleanLongText(body.nutrition)}`,
    body.has_nutritionist !== undefined && `Acompanhamento com nutricionista: ${boolValue(body.has_nutritionist) ? "sim" : "não"}`,
    `Refeições/dia: ${body.meals_per_day || "não informado"}`,
    mealTimes.length && `Horários habituais: ${mealTimes.join(", ")}`,
    body.meal_routine && `Horários ${routineLabels[String(body.meal_routine)] || body.meal_routine}`,
    body.train_time && `Treina no período: ${cleanLongText(body.train_time, 80)}`,
    body.train_fasted && `Treina em jejum: ${fastedLabels[String(body.train_fasted)] || body.train_fasted}`,
    body.appetite_wake && `Fome ao acordar: ${appetiteLabels[String(body.appetite_wake)] || body.appetite_wake}`,
    body.food_likes && `Gosta de: ${cleanLongText(body.food_likes)}`,
    body.food_dislikes && `NÃO gosta / evitar: ${cleanLongText(body.food_dislikes)}`,
    body.hydration && `Hidratação atual: ${cleanLongText(body.hydration, 60)}`,
    body.gi_sensitivities && `Desconfortos digestivos: ${cleanLongText(body.gi_sensitivities, 200)}`,
    body.fueling_strategy && `Nutrição em treino/prova longa: ${cleanLongText(body.fueling_strategy, 200)}`,
  ].filter(Boolean).join(" | ");
}

async function findExistingStudent(companyId: string, student: Record<string, unknown>) {
  const email = normalizeEmail(student.email);
  const countryCode = normalizeCountryCode(student.country_code);
  const cpf = normalizeFiscalDocument(student.cpf, countryCode);
  if (email) {
    const { data } = await supabase
      .from("students")
      .select("id, full_name, status")
      .eq("company_id", companyId)
      .ilike("email", escapeLikePattern(email))
      .maybeSingle();
    if (data?.id) return data;
  }
  if (cpf) {
    if (countryCode === "BR") {
      const { data } = await supabase
        .from("students")
        .select("id, full_name, status")
        .eq("company_id", companyId)
        .eq("cpf", cpf)
        .maybeSingle();
      if (data?.id) return data;
    } else {
      const { data } = await supabase
        .from("students")
        .select("id, full_name, status, cpf, country_code")
        .eq("company_id", companyId)
        .eq("country_code", countryCode)
        .not("cpf", "is", null)
        .limit(2000);
      const match = (data || []).find((candidate) =>
        normalizeFiscalDocument(candidate.cpf, candidate.country_code) === cpf
      );
      if (match?.id) return match;
    }
  }
  return null;
}

async function requireStaff(req: Request, studentId: unknown) {
  if (!isUuid(studentId)) throw new HttpError(400, "studentId inválido.");
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) throw new HttpError(401, "Unauthorized");
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser(
    authHeader.slice("Bearer ".length),
  );
  if (userError || !userData?.user?.id) throw new HttpError(401, "Unauthorized");
  const tenant = await assertTenantAccess(supabase, { sub: userData.user.id }, { studentId });
  const roles = await Promise.all(
    ["master", "admin", "coordinator", "trainer", "secretary"].map((role) =>
      supabase.rpc("has_role", { _user_id: tenant.userId, _role: role })
    ),
  );
  const roleError = roles.find((result) => result.error)?.error;
  if (roleError) throw new HttpError(503, `Falha ao validar função: ${roleError.message}`);
  if (!roles.some((result) => result.data === true)) throw new HttpError(403, "Forbidden");
  await requireCompanyFeature(supabase, tenant.companyId, "hasRegistration");
  return tenant;
}

async function requireCompanyStaff(req: Request, companyId: unknown) {
  if (!isUuid(companyId)) throw new HttpError(400, "companyId inválido.");
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) throw new HttpError(401, "Unauthorized");
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } = await authClient.auth.getUser(
    authHeader.slice("Bearer ".length),
  );
  if (userError || !userData?.user?.id) throw new HttpError(401, "Unauthorized");
  const userId = userData.user.id;
  const tenant = await assertTenantAccess(
    supabase,
    { sub: userId },
    { companyId, requireStaff: true },
  );
  const roleResults = await Promise.all(
    ["master", "admin", "coordinator", "trainer", "secretary"].map((role) =>
      supabase.rpc("has_role", { _user_id: userId, _role: role })
    ),
  );
  const roleError = roleResults.find((result) => result.error)?.error;
  if (roleError) throw new HttpError(503, `Falha ao validar função: ${roleError.message}`);
  if (!roleResults.some((result) => result.data === true)) throw new HttpError(403, "Forbidden");
  await requireCompanyFeature(supabase, tenant.companyId, "hasRegistration");
  return { userId, companyId: tenant.companyId };
}

async function preRegister(body: Record<string, unknown>) {
  const whatsappConfirmed = body.whatsappConfirmed === true;
  if (!whatsappConfirmed) throw new HttpError(422, "Confirme o número de WhatsApp antes de enviar o pré-cadastro.");
  const company = await resolvePreRegistrationCompany(body);
  await requireCompanyFeature(supabase, company.id, "hasRegistration");
  const versioned = await prepareVersionedPreRegistration(supabase as unknown as FormReadClient, company.id, body);
  const validated = validatePreRegistrationSubmission(versioned?.legacyBody ?? body, versioned?.customFields ?? []);
  const { fullName, phone, budgetRange, preferredContactPeriod, answers } = validated;

  const submittedAt = new Date().toISOString();
  const leadPayload = {
    company_id: company.id,
    full_name: fullName,
    phone,
    source: "public_pre_registration",
    stage: "interested",
    budget_range: budgetRange,
    preferred_contact_period: preferredContactPeriod,
    pre_registration_answers: versioned ? { ...answers, __form: versioned.snapshot } : answers,
    submitted_at: submittedAt,
    updated_at: submittedAt,
  };
  const { data: existing, error: existingError } = await supabase
    .from("leads")
    .select("id, stage")
    .eq("company_id", company.id)
    .eq("phone", phone)
    .is("converted_to_student_id", null)
    .maybeSingle();
  if (existingError) throw new HttpError(500, `Falha ao consultar pré-cadastro: ${existingError.message}`);

  let leadId: string;
  if (existing?.id) {
    const updatePayload = existing.stage === "contacted" ? { ...leadPayload, stage: "contacted" } : leadPayload;
    const updated = await supabase.from("leads").update(updatePayload).eq("id", existing.id).select("id").single();
    if (updated.error || !updated.data) throw new HttpError(500, `Falha ao atualizar pré-cadastro: ${updated.error?.message || "erro desconhecido"}`);
    leadId = updated.data.id;
  } else {
    const created = await supabase.from("leads").insert(leadPayload).select("id").single();
    if (created.error || !created.data) throw new HttpError(500, `Falha ao salvar pré-cadastro: ${created.error?.message || "erro desconhecido"}`);
    leadId = created.data.id;
  }

  const followUpNotice = preRegistrationFollowUpNotice();
  const confirmation = await sendPreRegistrationConfirmation({
    admin: supabase,
    leadId,
    companyId: company.id,
    fullName,
    phone: cleanText(body.whatsapp) || phone,
    countryCode: /^\+(?!55)/.test(cleanText(body.whatsapp)) ? "INTL" : "BR",
    text: buildPreRegistrationConfirmationMessage(fullName, followUpNotice),
  });
  return {
    leadId,
    firstName: fullName.split(/\s+/)[0],
    followUpNotice,
    confirmationMessageSent: confirmation.sent,
  };
}

async function preRegisterCanary(req: Request, body: Record<string, unknown>) {
  // Este caminho existe apenas para validar staging sem criar lead, conversa,
  // evento ou mensagem. Mesmo que o secret seja copiado por engano para prod,
  // o project ref canônico mantém o canário fechado.
  if (PROJECT_REF === PRODUCTION_PROJECT_REF) throw new HttpError(404, "Ação inválida.");
  const expected = Deno.env.get("PRE_REGISTRATION_CANARY_TOKEN") || "";
  const received = req.headers.get("x-pre-registration-canary") || "";
  if (expected.length < 32 || !constantTimeEqual(received, expected)) {
    throw new HttpError(404, "Ação inválida.");
  }
  if (body.whatsappConfirmed !== true) {
    throw new HttpError(422, "Confirme o número de WhatsApp antes de validar o pré-cadastro.");
  }
  const validated = validatePreRegistrationSubmission(body);
  const company = await resolvePreRegistrationCompany(body);
  const followUpNotice = preRegistrationFollowUpNotice();
  const message = buildPreRegistrationConfirmationMessage(validated.fullName, followUpNotice);
  return {
    valid: true,
    environment: "staging",
    companyFound: true,
    confirmationMessageReady: message.length > 0,
  };
}

async function loadLeadForStaff(req: Request, leadId: unknown) {
  if (!isUuid(leadId)) throw new HttpError(400, "leadId inválido.");
  const { data: lead, error } = await supabase.from("leads").select("*").eq("id", leadId).maybeSingle();
  if (error) throw new HttpError(500, `Falha ao carregar interessado: ${error.message}`);
  if (!lead) throw new HttpError(404, "Interessado não encontrado.");
  const tenant = await requireCompanyStaff(req, lead.company_id);
  return { lead, tenant };
}

async function requireOperationalTransition(companyId: string, source: unknown, target: OperationalStage, status?: unknown) {
  if (!await companyOperationTransitionAllowed(supabase, companyId, source, target, status)) {
    throw new HttpError(403, 'Transição operacional indisponível.');
  }
}

async function markLeadContacted(req: Request, leadId: unknown, outcome: unknown = "in_conversation") {
  const { lead, tenant } = await loadLeadForStaff(req, leadId);
  await requireOperationalTransition(tenant.companyId, lead.stage, 'contacted');
  const contactOutcome = cleanText(outcome) || "in_conversation";
  if (!["in_conversation", "no_response", "follow_up", "qualified", "not_fit"].includes(contactOutcome)) {
    throw new HttpError(422, "Classificação de contato inválida.");
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase.from("leads").update({
    stage: "contacted",
    contact_outcome: contactOutcome,
    contacted_at: lead.contacted_at || now,
    last_contact_at: now,
    assigned_to: lead.assigned_to || tenant.userId,
    updated_at: now,
  }).eq("id", lead.id).eq("company_id", tenant.companyId).select("id, stage, contact_outcome, contacted_at").single();
  if (error) throw new HttpError(500, `Falha ao registrar contato: ${error.message}`);
  return data;
}

function anamnesisFromLead(lead: Record<string, unknown>, studentId: string) {
  const answers = lead.pre_registration_answers && typeof lead.pre_registration_answers === "object"
    ? lead.pre_registration_answers as Record<string, unknown>
    : {};
  const modalities = asArray(answers.modalities);
  const allEquipment = asArray(answers.available_equipment);
  const equipmentContext = [
    cleanLongText(answers.training_location, 160),
    allEquipment.join(", "),
  ].filter(Boolean).join(" | ");
  const strength = answers.interest_strength !== undefined
    ? boolValue(answers.interest_strength)
    : includesAny(modalities, ["musculacao", "funcional", "crossfit"]);
  const running = answers.interest_running !== undefined
    ? boolValue(answers.interest_running)
    : includesAny(modalities, ["corrida", "triathlon"]);
  const swimming = answers.interest_swimming !== undefined
    ? boolValue(answers.interest_swimming)
    : includesAny(modalities, ["natacao", "natação", "triathlon"]);
  const cycling = answers.interest_cycling !== undefined
    ? boolValue(answers.interest_cycling)
    : includesAny(modalities, ["bike", "ciclismo", "triathlon"]);
  const nutrition = answers.interest_nutrition === undefined
    ? true
    : boolValue(answers.interest_nutrition);
  const practicedEndurance = includesAny(modalities, ["corrida", "natacao", "natação", "bike", "ciclismo", "triathlon"]);
  const durations = resolveAnamnesisDurations(answers, {
    strength,
    endurance: running || swimming || cycling,
  });
  const clinicalText = buildClinicalText(answers);
  const cardioDetail = [
    running && `CORRIDA: ${[
      answers.run_where && cleanLongText(answers.run_where, 120),
      answers.run_best_time && "melhor tempo " + cleanLongText(answers.run_best_time, 120),
    ].filter(Boolean).join(", ") || "detalhes não informados"}`,
    swimming && `NATAÇÃO: ${[
      answers.swim_pool && "piscina " + cleanLongText(answers.swim_pool, 80),
      answers.swim_level && "nível " + cleanLongText(answers.swim_level, 80),
      answers.swim_volume && "volume " + cleanLongText(answers.swim_volume, 120),
      answers.swim_best && "melhor tempo/pace " + cleanLongText(answers.swim_best, 80),
    ].filter(Boolean).join(", ") || "detalhes não informados"}`,
    cycling && `CICLISMO: ${[
      answers.bike_type && cleanLongText(answers.bike_type, 80),
      answers.bike_volume && "volume " + cleanLongText(answers.bike_volume, 120),
      answers.bike_ftp && "FTP/potência " + cleanLongText(answers.bike_ftp, 60),
      boolValue(answers.bike_power) && "tem medidor de potência",
    ].filter(Boolean).join(", ") || "detalhes não informados"}`,
    answers.perceived_recovery && `Recuperação percebida hoje: ${answers.perceived_recovery}/10`,
    answers.current_volume_weekly && `Volume atual: ${answers.current_volume_weekly} ${answers.current_volume_unit === "hours_week" ? "h/sem" : "km/sem"}`,
  ].filter(Boolean);
  const notes = [
    answers.goals && `Metas: ${cleanLongText(answers.goals)}`,
    answers.training_days && `Dias atuais de treino: ${cleanLongText(answers.training_days)}`,
    answers.profession && `Profissão/rotina: ${cleanLongText(answers.profession)}`,
    answers.aware_of_trilogy !== undefined && `Consciência treino + alimentação + sono: ${boolValue(answers.aware_of_trilogy) ? "sim" : "não"}`,
    answers.feel_in_3_months && `Como quer se sentir em 3 meses: ${cleanLongText(answers.feel_in_3_months)}`,
    answers.biggest_obstacle && `Maior obstáculo: ${cleanLongText(answers.biggest_obstacle)}`,
    answers.sleep_hours && `Horas de sono: ${cleanLongText(answers.sleep_hours, 80)}`,
    answers.restorative_sleep !== undefined && `Sono reparador: ${boolValue(answers.restorative_sleep) ? "sim" : "não"}`,
    answers.supplements && `Suplementos: ${cleanLongText(answers.supplements)}`,
    ...cardioDetail,
    answers.extra_comments && `Comentários: ${cleanLongText(answers.extra_comments)}`,
    `Investimento mensal em saúde: ${cleanText(lead.budget_range) || "não informado"}`,
    `Melhor horário para contato: ${cleanText(lead.preferred_contact_period) || "não informado"}`,
  ].filter(Boolean).join("\n");
  return {
    student_id: studentId,
    company_id: lead.company_id,
    age: numberOrNull(answers.age),
    body_fat_percent: numberOrNull(answers.body_fat_percent),
    objective: cleanLongText(answers.objective || answers.goals, 300) || null,
    activity_level: cleanLongText(answers.activity_level, 120) || null,
    is_endurance_athlete: practicedEndurance,
    training_modality: cleanLongText(modalities.filter((item) => !/^nenhum$/i.test(item.trim())).join(" + ") || "nenhum", 300) || null,
    days_per_week_strength: strength
      ? (numberOrNull(answers.days_strength) ?? numberOrNull(answers.available_days))
      : null,
    days_per_week_cardio: (running || swimming || cycling)
      ? (numberOrNull(answers.days_cardio) ?? numberOrNull(answers.available_days))
      : null,
    ...durations,
    equipment: cleanLongText(answers.equipment || equipmentContext, 500) || null,
    experience_months: numberOrNull(answers.experience_months),
    sport: running ? "corrida" : swimming ? "natacao" : cycling ? "ciclismo" : null,
    fcmax: numberOrNull(answers.fcmax),
    fcrep: numberOrNull(answers.fcrep),
    current_volume_weekly: numberOrNull(answers.current_volume_weekly),
    current_volume_unit: answers.current_volume_unit === "hours_week" ? "hours_week" : "km_week",
    cardio_goal: cleanLongText(answers.cardio_goal || answers.sport_goal, 300) || null,
    stress_score: numberOrNull(answers.stress_score),
    sleep_quality: numberOrNull(answers.sleep_quality),
    injuries: [
      cleanLongText(answers.injuries),
      answers.current_pain && `Dor atual: ${cleanLongText(answers.current_pain)}`,
      answers.diseases && `Doenças/remédios: ${cleanLongText(answers.diseases)}`,
      answers.medical_conditions && `Condições médicas: ${cleanLongText(answers.medical_conditions)}`,
      answers.medications && `Medicamentos: ${cleanLongText(answers.medications)}`,
      clinicalText,
    ].filter(Boolean).join(" | ") || null,
    food_restrictions: cleanLongText(answers.food_restrictions || answers.food_preferences, 1000) || null,
    nutrition_context: buildNutritionContext(answers) || null,
    budget_food: cleanLongText(answers.budget_food || "moderado", 80) || null,
    meals_per_day: numberOrNull(answers.meals_per_day),
    has_kitchen: answers.has_kitchen === undefined ? true : boolValue(answers.has_kitchen),
    has_nutritionist: boolValue(answers.has_nutritionist),
    notes,
    wants_strength: strength,
    wants_running: running,
    wants_swimming: swimming,
    wants_cycling: cycling,
    wants_nutrition: nutrition,
    shown_blocks: [
      "pré-cadastro",
      "dados",
      "objetivo",
      "treino",
      "saude",
      "clinica",
      nutrition && "nutricao",
      strength && "musculacao",
      running && "corrida",
      swimming && "natacao",
      cycling && "ciclismo",
    ].filter(Boolean),
    updated_at: new Date().toISOString(),
  };
}

async function convertLeadToFiscal(req: Request, leadId: unknown, phoneCountry: unknown, phoneFormat: unknown, confirmedPhone: unknown) {
  const { lead, tenant } = await loadLeadForStaff(req, leadId);
  const answers = lead.pre_registration_answers && typeof lead.pre_registration_answers === 'object'
    ? lead.pre_registration_answers as Record<string, unknown> : {};
  const demographics: Record<string, unknown> = {};
  const gender = cleanText(answers.gender).toUpperCase();
  if (['M', 'F'].includes(gender)) demographics.gender = gender;
  const weight = numberOrNull(answers.weight_kg), height = numberOrNull(answers.height_cm);
  if (weight !== null) demographics.weight_kg = weight;
  if (height !== null) demographics.height_cm = height;
  // Authenticated actor and captured lead version are rechecked inside one SQL
  // transaction; no student/anamnesis/link/stage writes happen over separate HTTP calls.
  const result = await atomicRegistration(supabase, 'convert_lead_to_fiscal_atomic', {
    _lead_id: lead.id, _actor_id: tenant.userId, _expected_updated_at: lead.updated_at,
    _anamnesis: anamnesisFromLead(lead, lead.id), _demographics: demographics,
    _phone_country: cleanText(phoneCountry).toUpperCase(), _phone_format: cleanText(phoneFormat), _confirmed_phone: cleanText(confirmedPhone),
  }, tenant.companyId);
  return {
    leadId: result.leadId, studentId: result.studentId, token: result.token,
    expiresAt: result.expires_at, registrationUrl: `${APP_URL}/cadastro-fiscal/${result.token}`,
    messageSent: false, phoneDigits: result.confirmedPhone,
  };
}

type RegistrationLink = {
  id: string;
  student_id: string;
  company_id: string;
  expires_at: string;
  completed_at: string | null;
};

async function resolveRegistrationToken(token: unknown, recordUsage = true): Promise<RegistrationLink> {
  if (!isUuid(token)) throw new HttpError(404, "Link de cadastro inválido.");
  const { data, error } = await supabase
    .from("public_registration_links")
    .select("id, student_id, company_id, expires_at, completed_at, revoked_at")
    .eq("token", token)
    .maybeSingle();
  if (error) throw new HttpError(500, `Falha ao validar link: ${error.message}`);
  if (!data) throw new HttpError(404, "Link de cadastro inválido.");
  if (data.revoked_at || new Date(data.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, "Este link de cadastro expirou. Solicite um novo link.");
  }
  if (data.completed_at) {
    throw new HttpError(410, "Este cadastro já foi concluído. Solicite um novo link para alterar os dados.");
  }
  if (recordUsage) {
    await supabase.from("public_registration_links")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", data.id);
  }
  return data;
}

async function createRegistrationLink(req: Request, studentId: unknown) {
  const tenant = await requireStaff(req, studentId);
  return await atomicRegistration(supabase, 'prepare_registration_link_atomic', {
    _student_id: studentId, _actor_id: tenant.userId,
  }, tenant.companyId);
}

async function sendRegistrationLink(req: Request, studentId: unknown, attemptId?: unknown) {
  const registration = await createRegistrationLink(req, studentId);
  const student = registration.student as {
    id: string;
    full_name: string;
    phone: string | null;
    whatsapp: string | null;
    country_code: string | null;
  };
  const registrationUrl = `${APP_URL}/cadastro-fiscal/${registration.token}`;
  const phoneCandidates = [student.phone, student.whatsapp]
    .map((value) => onlyDigits(value))
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const eventAttempt = isUuid(attemptId) ? String(attemptId) : registration.token;
  const sendResult = await sendFunnelWhatsAppMessage({
    admin: supabase,
    studentId: student.id,
    companyId: registration.company_id,
    fullName: student.full_name,
    phone: phoneCandidates[0] || null,
    countryCode: student.country_code,
    text: buildFiscalRegistrationMessage(student.full_name, registrationUrl),
    templateValues: { link: registrationUrl },
    eventType: "fiscal_registration_link_sent",
    eventKey: `fiscal_registration_link_sent:${eventAttempt}`,
    payload: {
      registration_link_id: registration.id,
      registration_token: registration.token,
    },
  });

  return {
    ...registration,
    registrationUrl,
    messageSent: sendResult.sent,
    messageError: sendResult.sent ? null : sendResult.reason || "Falha ao enviar cadastro fiscal.",
  };
}

async function createPaymentLink(studentId: string, companyId: string) {
  const now = new Date().toISOString();
  const existing = await supabase.from("public_payment_links")
    .select("id, token, expires_at")
    .eq("student_id", studentId)
    .eq("company_id", companyId)
    .is("renewal_of_enrollment_id", null)
    .is("revoked_at", null)
    .gt("expires_at", now)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing.error) throw new HttpError(500, `Falha ao consultar checkout: ${existing.error.message}`);
  if (existing.data) return existing.data;
  const created = await supabase.from("public_payment_links").insert({
    student_id: studentId,
    company_id: companyId,
  }).select("id, token, expires_at").single();
  if (created.error || !created.data) {
    throw new HttpError(500, `Falha ao criar checkout: ${created.error?.message || "erro desconhecido"}`);
  }
  return created.data;
}

const allowedStudentFields = [
  "birth_date", "email", "phone", "cpf", "cep", "address", "address_number",
  "neighborhood", "city", "state", "whatsapp", "country_code",
] as const;

// Use the shared phase-one equivalence rules, with explicit country context.
// Neither a second input nor the fiscal country may silently choose a recipient.
function registrationContact(student: Record<string, unknown>) {
  const country = normalizeCountryCode(student.country_code);
  if (!country) throw new HttpError(422, "Informe um país válido para o contato.");
  const key = (value: unknown): string | null => {
    const raw = cleanText(value);
    if (!raw) return null;
    if (raw.includes("@")) throw new HttpError(422, "Informe um telefone de contato válido.");
    const digits = onlyDigits(raw);
    if (country === "BR") {
      const local = normalizeWhatsAppPhoneKey(raw);
      if (!local || !/^[1-9][0-9]{9,10}$/.test(local)
        || (local.length === 11 && local[2] !== "9")
        || (raw.startsWith("+") && !digits.startsWith("55"))) {
        throw new HttpError(422, "Informe um WhatsApp brasileiro válido.");
      }
      return `55${local}`;
    }
    // Non-BR inputs are fully qualified digits, as in the existing fiscal
    // contract. Preserve them; never infer a calling code or truncate to BR.
    if (!/^[1-9][0-9]{7,14}$/.test(digits)) throw new HttpError(422, "Informe um contato internacional válido.");
    const normalized = normalizeWhatsAppPhoneKey(`+${digits}`);
    if (!normalized) throw new HttpError(422, "Informe um contato internacional válido.");
    return digits.startsWith("55") && (digits.length === 12 || digits.length === 13)
      ? `55${normalized}` : normalized;
  };
  const phone = key(student.phone);
  const whatsapp = key(student.whatsapp);
  if (phone && whatsapp && phone !== whatsapp) {
    throw new HttpError(422, "Os telefones informados são distintos. Confirme um único contato.");
  }
  if (!phone && !whatsapp) throw new HttpError(422, "Informe o contato de WhatsApp.");
  return phone || whatsapp!;
}

function fiscalPayload(student: Record<string, unknown>) {
  const payload: Record<string, unknown> = {};
  for (const key of allowedStudentFields) {
    if (student[key] !== undefined) payload[key] = student[key];
  }
  payload.email = normalizeEmail(student.email);
  Object.assign(payload, countryAwareFiscalFields(student));
  const contact = registrationContact(student);
  payload.whatsapp = contact;
  payload.phone = contact;
  return payload;
}

function billingPayloadForRegistration(student: Record<string, unknown>, fallbackName: unknown) {
  if (!supportsAsaasBilling(student.country_code)) return { billing_country_code: null };
  return {
    billing_country_code: "BR",
    billing_name: cleanText(student.full_name || fallbackName),
    billing_email: normalizeEmail(student.email),
    billing_cpf_cnpj: onlyDigits(student.cpf),
    billing_postal_code: onlyDigits(student.cep),
    billing_address: cleanText(student.address),
    billing_address_number: cleanText(student.address_number),
    billing_neighborhood: cleanText(student.neighborhood),
    billing_phone: onlyDigits(student.whatsapp || student.phone),
  };
}

async function completeFiscalRegistration(link: RegistrationLink, studentInput: Record<string, unknown>) {
  const { data: currentStudent, error: studentError } = await supabase.from("students")
    .select("id, full_name, status, whatsapp, phone, country_code, updated_at")
    .eq("id", link.student_id)
    .eq("company_id", link.company_id)
    .maybeSingle();
  if (studentError) throw new HttpError(500, `Falha ao carregar cadastro: ${studentError.message}`);
  if (!currentStudent) throw new HttpError(404, "Cadastro não encontrado.");
  if (typeof currentStudent.updated_at !== "string" || !currentStudent.updated_at) {
    throw new HttpError(503, "Não foi possível verificar a versão do cadastro. Tente novamente.");
  }

  // The token binds the profile, not a browser's old contact snapshot. Staff
  // edits made BEFORE this request must not be overwritten by a fresh read-CAS.
  let contactInput = studentInput;
  if (cleanText(currentStudent.phone) || cleanText(currentStudent.whatsapp)) {
    let officialContact: string;
    try {
      officialContact = registrationContact(currentStudent);
    } catch {
      throw new HttpError(409, "O contato oficial precisa de revisão pela equipe antes de concluir o cadastro.");
    }
    const officialCountry = normalizeCountryCode(currentStudent.country_code);
    contactInput = { ...studentInput, country_code: officialCountry };
    let incomingContact: string;
    try {
      incomingContact = registrationContact(contactInput);
    } catch (contactError) {
      // A valid old international contact may be invalid under the corrected
      // official country. That is a stale-contact conflict, not permission to
      // reinterpret it as a new official recipient.
      let oldClientContact: string | null = null;
      try { oldClientContact = registrationContact(studentInput); } catch { /* invalid direct input */ }
      if (oldClientContact && oldClientContact !== officialContact) {
        throw new HttpError(409, "O contato oficial mudou. Solicite à equipe a atualização dos dados antes de continuar.");
      }
      throw contactError;
    }
    if (incomingContact !== officialContact) {
      throw new HttpError(409, "O contato oficial mudou. Solicite à equipe a atualização dos dados antes de continuar.");
    }
  }
  const normalizedInput = { ...contactInput, ...fiscalPayload(contactInput) };
  const missing = fiscalRegistrationValidation(normalizedInput);
  if (missing.length) throw new HttpError(422, `Complete os dados fiscais: ${missing.join(", ")}.`);

  const completedAt = new Date().toISOString();
  const activeStudent = ["active", "awaiting_renewal"].includes(currentStudent.status || "");
  const payload: Record<string, unknown> = {
    ...fiscalPayload(normalizedInput),
    ...billingPayloadForRegistration(normalizedInput, currentStudent.full_name),
    status: activeStudent ? currentStudent.status : "pending",
    sales_stage: activeStudent ? "active" : "payment_pending",
    fiscal_completed_at: completedAt,
  };
  // The canonical-contact trigger guards direct writers. This public token
  // flow must not impersonate a staff actor to use the authenticated editor RPC.
  const { data: savedStudent, error: updateError } = await supabase.from("students")
    .update(payload)
    .eq("id", currentStudent.id)
    .eq("company_id", link.company_id)
    .eq("updated_at", currentStudent.updated_at)
    .select("id, company_id, phone, whatsapp, country_code")
    .maybeSingle();
  if (updateError) throw new HttpError(updateError.code === "PT409" ? 409 : 503, "Não foi possível confirmar a atualização do cadastro. Recarregue e tente novamente.");
  if (!savedStudent) throw new HttpError(409, "O cadastro foi alterado. Recarregue antes de continuar.");
  if (savedStudent.id !== currentStudent.id || savedStudent.company_id !== link.company_id
    || savedStudent.phone !== payload.phone || savedStudent.whatsapp !== payload.whatsapp
    || savedStudent.country_code !== payload.country_code) {
    throw new HttpError(503, "A atualização do contato não foi confirmada. Recarregue antes de continuar.");
  }

  const { data: completedLink, error: linkError } = await supabase.from("public_registration_links")
    .update({ completed_at: completedAt, last_used_at: completedAt })
    .eq("id", link.id)
    .eq("student_id", currentStudent.id)
    .eq("company_id", link.company_id)
    .is("completed_at", null)
    .is("revoked_at", null)
    .gt("expires_at", completedAt)
    .select("id, student_id, company_id, completed_at")
    .maybeSingle();
  if (linkError) throw new HttpError(503, "Não foi possível confirmar a conclusão do cadastro. Tente novamente.");
  if (!completedLink || completedLink.id !== link.id || completedLink.student_id !== currentStudent.id
    || completedLink.company_id !== link.company_id || Date.parse(completedLink.completed_at ?? "") !== Date.parse(completedAt)) {
    throw new HttpError(409, "O link de cadastro mudou ou expirou. Solicite um novo link.");
  }

  const paymentLink = await createPaymentLink(currentStudent.id, link.company_id);
  const paymentUrl = `${APP_URL}/pagamento/${paymentLink.token}`;
  const phone = String(payload.whatsapp || currentStudent.whatsapp || currentStudent.phone || "");
  const sendResult = await sendFunnelWhatsAppMessage({
    admin: supabase,
    studentId: currentStudent.id,
    companyId: link.company_id,
    fullName: currentStudent.full_name,
    phone,
    countryCode: String(payload.country_code || currentStudent.country_code || "BR"),
    text: buildPaymentLinkMessage(currentStudent.full_name, paymentUrl),
    templateValues: { link: paymentUrl },
    eventType: "payment_link_sent",
    eventKey: `payment_link_sent:${paymentLink.id}`,
    payload: { payment_link_id: paymentLink.id },
  });
  if (sendResult.sent) {
    await supabase.from("students")
      .update({ payment_link_sent_at: new Date().toISOString() })
      .eq("id", currentStudent.id);
  }
  return {
    studentId: currentStudent.id,
    paymentToken: paymentLink.token,
    paymentUrl,
    paymentMessageSent: sendResult.sent,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const body = await req.json();
    const action = typeof body?.action === "string" ? body.action : "";

    if (action === "create-link") {
      return json(await createRegistrationLink(req, body.studentId));
    }

    if (action === "send-link") {
      return json(await sendRegistrationLink(req, body.studentId, body.attemptId));
    }

    if (action === "pre-register") {
      return json(await preRegister(body));
    }

    if (action === "pre-register-canary") {
      return json(await preRegisterCanary(req, body));
    }

    if (action === "mark-lead-contacted") {
      return json(await markLeadContacted(req, body.leadId, body.outcome));
    }

    if (action === "convert-lead") {
      return json(await convertLeadToFiscal(req, body.leadId, body.phoneCountry, body.phoneFormat, body.confirmedPhone));
    }

    if (action === "context") {
      if (body.token) {
        const link = await resolveRegistrationToken(body.token);
        const [{ data: student, error: studentError }, { data: company, error: companyError }, branding] =
          await Promise.all([
            supabase.from("students")
              .select("id, full_name, birth_date, email, phone, cpf, cep, address, address_number, neighborhood, city, state, whatsapp, country_code")
              .eq("id", link.student_id).eq("company_id", link.company_id).maybeSingle(),
            supabase.from("companies")
              .select("id, name, slug").eq("id", link.company_id).eq("is_active", true).maybeSingle(),
            getBranding(link.company_id),
          ]);
        if (studentError || companyError) throw new HttpError(500, "Falha ao carregar cadastro.");
        if (!student || !company) throw new HttpError(404, "Cadastro não encontrado.");
        return json({ mode: "fiscal", student, company, branding, expiresAt: link.expires_at });
      }

      const company = await resolveCompany(body.slug ?? null);
      if (!company) throw new HttpError(404, "Empresa não encontrada.");
      return json({ mode: "public", company, branding: await getBranding(company.id),
        form_definition: await loadPublishedForm(supabase as unknown as FormReadClient, company.id, 'pre_registration') });
    }

    if (action === "complete") {
      // No token-use write before the official-contact and fiscal preflight.
      const link = await resolveRegistrationToken(body.token, false);
      return json(await completeFiscalRegistration(link, body.student || {}));
    }

    return json({ error: "Ação inválida" }, 400);
  } catch (error) {
    console.error("public-registration:", error);
    const status = error instanceof HttpError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Erro interno";
    return json({ error: message }, status);
  }
});
