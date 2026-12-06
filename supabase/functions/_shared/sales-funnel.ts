import { dispatchConfiguredMessageSequence } from "./message-sequence.ts";
import { normalizeWhatsAppPhoneKey } from "./whatsappIdentity.ts";
import { DEFAULT_COMPANY_PRODUCT_SETTINGS, readCompanyProductSettings, type WhatsAppEvent } from "./company-product-settings.ts";
import { eventMessage, eventMessageSequence, messageValues } from "./communication-policy.ts";
import { requireCompanyFeature, type FeatureEntitlementClient } from "./company-feature-entitlements.ts";
import { isWhatsAppInstanceLiveConnected } from "./whatsappLiveInstance.ts";

type SupabaseAdmin = {
  from: (table: string) => any;
};

type DenoGlobal = typeof globalThis & {
  Deno?: { env?: { get?: (key: string) => string | undefined } };
};

function readEdgeEnv(key: string): string {
  return (globalThis as DenoGlobal).Deno?.env?.get?.(key) || "";
}

export type FunnelMessageResult = {
  sent: boolean;
  reason?: string;
  chatId?: string;
};

export function addBusinessDays(start: Date, amount: number): Date {
  const result = new Date(start);
  let remaining = Math.max(0, Math.trunc(amount));
  while (remaining > 0) {
    result.setUTCDate(result.getUTCDate() + 1);
    const weekday = result.getUTCDay();
    if (weekday !== 0 && weekday !== 6) remaining -= 1;
  }
  return result;
}

export function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || "tudo bem";
}

export function buildPaymentLinkMessage(fullName: string, paymentUrl: string): string {
  return `Oi, ${firstName(fullName)}! Seu cadastro foi concluído. Agora escolha seu plano e faça o pagamento com segurança pelo Asaas: ${paymentUrl}`;
}

const ASSESSMENT_BUSINESS_DAYS = 2;

export function buildFiscalRegistrationMessage(fullName: string, registrationUrl: string): string {
  return [
    `Oi, ${firstName(fullName)}! Vamos seguir com seu cadastro com a nossa equipe.`,
    `Neste link você completa os dados fiscais necessários para a nota e escolhe seu plano: ${registrationUrl}`,
    "O pagamento é feito com segurança pelo Pix do Asaas. Após o pagamento ser confirmado, você recebe as instruções da avaliação de movimento.",
    `Após o recebimento do material completo, a equipe tem até ${ASSESSMENT_BUSINESS_DAYS} dias úteis para concluir a avaliação. O prazo da primeira prescrição também começa a contar a partir desse recebimento.`,
  ].join("\n\n");
}

export function buildPreRegistrationConfirmationMessage(fullName: string, followUpNotice: string): string {
  return [
    `Oi, ${firstName(fullName)}! Recebemos seu pré-cadastro.`,
    "Estamos com uma procura alta neste momento.",
    followUpNotice,
  ].join("\n\n");
}

export function buildAssessmentOnboardingMessage(args: {
  fullName: string;
  hasAnamnesis: boolean;
  firstPrescriptionBusinessDays: number;
}): string {
  const anamnesisLine = args.hasAnamnesis
    ? "Sua anamnese já está registrada, então você não precisa responder novamente."
    : "A equipe vai conferir sua anamnese antes de finalizar a prescrição.";
  return [
    `Oi, ${firstName(args.fullName)}! Pagamento confirmado e seu plano já está ativo.`,
    anamnesisLine,
    "O próximo passo é a avaliação de movimento. A equipe vai enviar as instruções e acompanhar seu envio por aqui.",
    `Após o recebimento do material completo, a equipe tem até ${ASSESSMENT_BUSINESS_DAYS} dias úteis para concluir a avaliação de movimento e até ${Math.max(ASSESSMENT_BUSINESS_DAYS, args.firstPrescriptionBusinessDays)} dias úteis para entregar a primeira prescrição de treino.`,
  ].join("\n\n");
}

export function normalizeFunnelRemoteJid(
  phone: string,
  countryCode?: string | null,
): string | null {
  const normalizedCountry = String(countryCode || "").trim().toUpperCase();
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;

  if (normalizedCountry && normalizedCountry !== "BR") {
    return /^[1-9]\d{7,14}$/.test(digits)
      ? `${digits}@s.whatsapp.net`
      : null;
  }

  const phoneKey = normalizeWhatsAppPhoneKey(phone);
  if (!phoneKey) return null;
  const explicitForeign = /^\+(?!55)/.test(phone.trim()) ||
    (phoneKey.length >= 12 && !phoneKey.startsWith("55")) ||
    (/^1\d{10}$/.test(phoneKey) && phoneKey[2] !== "9");
  const canonical = explicitForeign ? phoneKey : `55${phoneKey}`;
  return `${canonical}@s.whatsapp.net`;
}

export async function claimFunnelEvent(
  admin: SupabaseAdmin,
  args: {
    studentId: string;
    companyId: string;
    eventType: string;
    eventKey: string;
    payload?: Record<string, unknown>;
  },
): Promise<boolean> {
  const row = {
    student_id: args.studentId,
    company_id: args.companyId,
    event_type: args.eventType,
    event_key: args.eventKey,
    status: "processing",
    payload: args.payload || {},
  };
  const inserted = await admin.from("student_funnel_events").insert(row);
  if (!inserted.error) return true;
  if (inserted.error.code !== "23505") {
    throw new Error(`Falha ao registrar evento do funil: ${inserted.error.message}`);
  }
  const existing = await admin.from("student_funnel_events")
    .select("status")
    .eq("student_id", args.studentId)
    .eq("event_key", args.eventKey)
    .maybeSingle();
  if (existing.data?.status !== "failed") return false;
  const retried = await admin.from("student_funnel_events").update({
    status: "processing",
    error: null,
    payload: args.payload || {},
    processed_at: null,
  }).eq("student_id", args.studentId).eq("event_key", args.eventKey);
  if (retried.error) throw new Error(`Falha ao reabrir evento do funil: ${retried.error.message}`);
  return true;
}

export async function completeFunnelEvent(
  admin: SupabaseAdmin,
  studentId: string,
  eventKey: string,
  status: "completed" | "failed",
  error?: string,
) {
  await admin.from("student_funnel_events").update({
    status,
    error: error ? error.slice(0, 1000) : null,
    processed_at: new Date().toISOString(),
  }).eq("student_id", studentId).eq("event_key", eventKey);
}

export async function sendFunnelWhatsAppMessage(args: {
  admin: SupabaseAdmin;
  studentId: string;
  companyId: string;
  fullName: string;
  phone: string | null;
  countryCode?: string | null;
  eventType: string;
  eventKey: string;
  payload?: Record<string, unknown>;
  templateValues?: Record<string, string>;
} & ({ text: string } | { eventType: "assessment_instructions_sent"; text?: undefined })): Promise<FunnelMessageResult> {
  const claimed = await claimFunnelEvent(args.admin, args);
  if (!claimed) return { sent: true, reason: "already_processed" };

  try {
    await requireCompanyFeature(args.admin as unknown as FeatureEntitlementClient, args.companyId, "hasWhatsApp");
    const event = ({
      fiscal_registration_link_sent: "fiscal_invite",
      payment_link_sent: "payment_link",
      assessment_instructions_sent: "assessment_onboarding",
    } as Partial<Record<string, WhatsAppEvent>>)[args.eventType];
    const envelope = event ? await readCompanyProductSettings(args.admin, args.companyId) : { settings: DEFAULT_COMPANY_PRODUCT_SETTINGS, version: 0 };
    const isAssessment = event === "assessment_onboarding";
    const firstPrescriptionDays = envelope.settings.business.assessment_sla_business_days;
    const fallback = args.text ?? buildAssessmentOnboardingMessage({
      fullName: args.fullName, hasAnamnesis: args.payload?.has_anamnesis === true,
      firstPrescriptionBusinessDays: firstPrescriptionDays,
    });
    const values = messageValues({
      nome: args.fullName, prazo: firstPrescriptionDays, data: "", ...args.templateValues,
      ...(isAssessment ? {
        prazo: Math.max(ASSESSMENT_BUSINESS_DAYS, firstPrescriptionDays),
        data: "a data definida a partir do recebimento do material",
      } : {}),
    }, envelope.settings.brand.company_name);
    const text = event && envelope.version > 0
      ? eventMessage(envelope.settings.messages, event, values, fallback) : fallback;
    const remoteJid = normalizeFunnelRemoteJid(args.phone || "", args.countryCode);
    if (!remoteJid) throw new Error("Aluno sem WhatsApp válido.");

    const instanceResult = await args.admin.from("whatsapp_instances")
      .select("id, instance_name, status")
      .eq("company_id", args.companyId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const instance = instanceResult.data;
    if (instanceResult.error) throw instanceResult.error;
    if (!instance?.instance_name || instance.status !== "connected") {
      throw new Error("WhatsApp da empresa não está conectado.");
    }

    const evoUrl = readEdgeEnv("EVOLUTION_API_URL");
    const evoKey = readEdgeEnv("EVOLUTION_API_KEY");
    if (!evoUrl || !evoKey) throw new Error("Evolution API não configurada.");
    // The cached status can lag behind a provider reconnect; confirm live.
    if (!await isWhatsAppInstanceLiveConnected({ baseUrl: evoUrl, apiKey: evoKey, instanceName: instance.instance_name })) {
      throw new Error("WhatsApp da empresa não está conectado.");
    }

    let chatResult = await args.admin.from("whatsapp_chats")
      .select("id, student_id")
      .eq("company_id", args.companyId)
      .eq("remote_jid", remoteJid)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (chatResult.error) throw chatResult.error;

    if (!chatResult.data) {
      chatResult = await args.admin.from("whatsapp_chats").insert({
        company_id: args.companyId,
        instance_id: instance.id,
        remote_jid: remoteJid,
        student_id: args.studentId,
        contact_name: args.fullName,
        unread_count: 0,
      }).select("id").single();
      if (chatResult.error) throw chatResult.error;
    } else {
      if (chatResult.data.student_id && chatResult.data.student_id !== args.studentId) {
        throw new Error("Conversa vinculada a outro aluno. Envio bloqueado para revisão.");
      }
      await args.admin.from("whatsapp_chats").update({
        student_id: args.studentId,
        contact_name: args.fullName,
      }).eq("id", chatResult.data.id);
    }

    await requireCompanyFeature(args.admin as unknown as FeatureEntitlementClient, args.companyId, "hasWhatsApp");
    const handledSequence = event && await dispatchConfiguredMessageSequence({
      admin: args.admin, companyId: args.companyId, chatId: chatResult.data.id,
      occurrence: `funnel:${args.studentId}:${args.eventKey}`,
      configured: !!envelope.settings.message_sequences?.[event],
      parts: eventMessageSequence(envelope.settings, event, values, fallback),
      recipient: remoteJid, instanceName: instance.instance_name, evoUrl, evoKey,
      metadata: { settingsVersion: envelope.version },
      beforeSend: async () => {
        const current = await args.admin.from('students').select('phone,whatsapp,country_code').eq('id', args.studentId).eq('company_id', args.companyId).maybeSingle();
        if (current.error || !current.data || normalizeFunnelRemoteJid(current.data.whatsapp || current.data.phone || '', current.data.country_code) !== remoteJid) throw new Error('sequence_recipient_changed');
        const chat = await args.admin.from('whatsapp_chats').select('student_id,remote_jid,instance_id').eq('id', chatResult.data.id).eq('company_id', args.companyId).maybeSingle();
        const live = await args.admin.from('whatsapp_instances').select('instance_name,status').eq('id', instance.id).eq('company_id', args.companyId).maybeSingle();
        if (chat.error || chat.data?.student_id !== args.studentId || chat.data?.remote_jid !== remoteJid || chat.data?.instance_id !== instance.id || live.error || live.data?.status !== 'connected' || live.data?.instance_name !== instance.instance_name) throw new Error('sequence_recipient_changed');
      },
    });
    if (!handledSequence) {
    const response = await fetch(`${evoUrl}/message/sendText/${instance.instance_name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoKey },
      body: JSON.stringify({ number: remoteJid.replace(/@.*$/, ""), text }),
    });
    if (!response.ok) {
      throw new Error(`Falha no provedor WhatsApp (status ${response.status}).`);
    }
    const providerPayload = await response.json().catch(() => ({}));
    const sentAt = new Date().toISOString();
    const messageResult = await args.admin.from("whatsapp_messages").insert({
      chat_id: chatResult.data.id,
      company_id: args.companyId,
      content: text,
      source: "outgoing",
      type: "text",
      is_from_me: true,
      message_id_external: providerPayload?.key?.id || null,
      origin: "automation",
      timestamp: sentAt,
    });
    if (messageResult.error) throw messageResult.error;
    await args.admin.from("whatsapp_chats").update({
      last_message: text,
      last_message_at: sentAt,
      updated_at: sentAt,
      unread_count: 0,
    }).eq("id", chatResult.data.id);
    }
    await completeFunnelEvent(args.admin, args.studentId, args.eventKey, "completed");
    return { sent: true, chatId: chatResult.data.id };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao enviar mensagem do funil.";
    await completeFunnelEvent(args.admin, args.studentId, args.eventKey, "failed", message);
    return { sent: false, reason: message };
  }
}

export async function sendPreRegistrationConfirmation(args: {
  admin: SupabaseAdmin;
  leadId: string;
  companyId: string;
  fullName: string;
  phone: string;
  countryCode?: string | null;
  text: string;
}): Promise<FunnelMessageResult> {
  const eventKey = "pre_registration_received:v1";
  const inserted = await args.admin.from("lead_funnel_events").insert({
    lead_id: args.leadId,
    company_id: args.companyId,
    event_type: "pre_registration_received",
    event_key: eventKey,
    status: "processing",
    payload: {},
  });
  if (inserted.error) {
    if (inserted.error.code !== "23505") {
      return { sent: false, reason: `Falha ao registrar confirmação: ${inserted.error.message}` };
    }
    const existing = await args.admin.from("lead_funnel_events")
      .select("status")
      .eq("lead_id", args.leadId)
      .eq("event_key", eventKey)
      .maybeSingle();
    if (existing.data?.status === "completed") return { sent: true, reason: "already_processed" };
    if (existing.data?.status === "processing") return { sent: false, reason: "already_processing" };
    const retried = await args.admin.from("lead_funnel_events").update({
      status: "processing",
      error: null,
      processed_at: null,
      updated_at: new Date().toISOString(),
    }).eq("lead_id", args.leadId).eq("event_key", eventKey).eq("status", "failed");
    if (retried.error) return { sent: false, reason: retried.error.message };
  }

  const finish = async (status: "completed" | "failed", error?: string) => {
    await args.admin.from("lead_funnel_events").update({
      status,
      error: error ? error.slice(0, 1000) : null,
      processed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("lead_id", args.leadId).eq("event_key", eventKey);
  };

  try {
    await requireCompanyFeature(args.admin as unknown as FeatureEntitlementClient, args.companyId, "hasWhatsApp");
    const envelope = await readCompanyProductSettings(args.admin, args.companyId);
    const text = envelope.version > 0 ? eventMessage(envelope.settings.messages, 'pre_registration_confirmation', messageValues({ nome: args.fullName }, envelope.settings.brand.company_name), args.text) : args.text;
    const remoteJid = normalizeFunnelRemoteJid(args.phone, args.countryCode);
    if (!remoteJid) throw new Error("WhatsApp inválido para confirmação.");
    const instanceResult = await args.admin.from("whatsapp_instances")
      .select("id, instance_name, status")
      .eq("company_id", args.companyId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (instanceResult.error) throw instanceResult.error;
    const instance = instanceResult.data;
    if (!instance?.instance_name || instance.status !== "connected") {
      throw new Error("WhatsApp da empresa não está conectado.");
    }

    let chatResult = await args.admin.from("whatsapp_chats")
      .select("id, student_id")
      .eq("company_id", args.companyId)
      .eq("instance_id", instance.id)
      .eq("remote_jid", remoteJid)
      .maybeSingle();
    if (chatResult.error) throw chatResult.error;
    if (!chatResult.data) {
      chatResult = await args.admin.from("whatsapp_chats").insert({
        company_id: args.companyId,
        instance_id: instance.id,
        remote_jid: remoteJid,
        contact_name: args.fullName,
        unread_count: 0,
      }).select("id, student_id").single();
      if (chatResult.error) {
        // Uma mensagem recebida pode ter criado a conversa entre a leitura e o insert.
        chatResult = await args.admin.from("whatsapp_chats")
          .select("id, student_id")
          .eq("company_id", args.companyId)
          .eq("instance_id", instance.id)
          .eq("remote_jid", remoteJid)
          .maybeSingle();
        if (chatResult.error || !chatResult.data) throw chatResult.error || new Error("Falha ao abrir conversa.");
      }
    }

    const evoUrl = readEdgeEnv("EVOLUTION_API_URL");
    const evoKey = readEdgeEnv("EVOLUTION_API_KEY");
    if (!evoUrl || !evoKey) throw new Error("Evolution API não configurada.");
    // The cached status can lag behind a provider reconnect; confirm live.
    if (!await isWhatsAppInstanceLiveConnected({ baseUrl: evoUrl, apiKey: evoKey, instanceName: instance.instance_name })) {
      throw new Error("WhatsApp da empresa não está conectado.");
    }
    await requireCompanyFeature(args.admin as unknown as FeatureEntitlementClient, args.companyId, "hasWhatsApp");
    const handledSequence = await dispatchConfiguredMessageSequence({
      admin: args.admin, companyId: args.companyId, chatId: chatResult.data.id,
      occurrence: `lead:${args.leadId}:${eventKey}`, configured: !!envelope.settings.message_sequences?.pre_registration_confirmation,
      parts: eventMessageSequence(envelope.settings, 'pre_registration_confirmation', messageValues({ nome: args.fullName }, envelope.settings.brand.company_name), args.text),
      recipient: remoteJid, instanceName: instance.instance_name, evoUrl, evoKey,
      metadata: { settingsVersion: envelope.version },
      beforeSend: async () => {
        const current = await args.admin.from('leads').select('phone').eq('id', args.leadId).eq('company_id', args.companyId).maybeSingle();
        const chat = await args.admin.from('whatsapp_chats').select('student_id,remote_jid,instance_id').eq('id', chatResult.data.id).eq('company_id', args.companyId).maybeSingle();
        const live = await args.admin.from('whatsapp_instances').select('instance_name,status').eq('id', instance.id).eq('company_id', args.companyId).maybeSingle();
        if (current.error || !current.data || normalizeFunnelRemoteJid(current.data.phone || '', args.countryCode) !== remoteJid || chat.error || chat.data?.remote_jid !== remoteJid || (chat.data?.student_id || null) !== (chatResult.data.student_id || null) || chat.data?.instance_id !== instance.id || live.error || live.data?.status !== 'connected' || live.data?.instance_name !== instance.instance_name) throw new Error('sequence_recipient_changed');
      },
    });
    if (!handledSequence) {
    const response = await fetch(`${evoUrl}/message/sendText/${instance.instance_name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: evoKey },
      body: JSON.stringify({ number: remoteJid.replace(/@.*$/, ""), text }),
    });
    if (!response.ok) throw new Error(`Falha no provedor WhatsApp (status ${response.status}).`);
    const providerPayload = await response.json().catch(() => ({}));
    const sentAt = new Date().toISOString();
    const messageResult = await args.admin.from("whatsapp_messages").insert({
      chat_id: chatResult.data.id,
      company_id: args.companyId,
      content: text,
      source: "outgoing",
      type: "text",
      is_from_me: true,
      message_id_external: providerPayload?.key?.id || null,
      origin: "automation",
      timestamp: sentAt,
    });
    if (messageResult.error) throw messageResult.error;
    await args.admin.from("whatsapp_chats").update({
      contact_name: args.fullName,
      last_message: text,
      last_message_at: sentAt,
      updated_at: sentAt,
      unread_count: 0,
    }).eq("id", chatResult.data.id).eq("company_id", args.companyId);
    }
    await finish("completed");
    return { sent: true, chatId: chatResult.data.id };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Falha ao enviar confirmação.";
    await finish("failed", reason);
    return { sent: false, reason };
  }
}
