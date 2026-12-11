import { isSecondaryCardInstallment, matchesLinkedSecondaryInstallment, matchesSecondaryInstallmentOrder, secondaryInstallmentOrderId, uniquePrimaryCardCharge } from "../_shared/asaas-installment-webhook.ts";
import { asaasPaymentStatus } from "../_shared/asaas-payment-status.ts";
import { shouldIgnoreUnknownAsaasCharge } from "../_shared/asaas-payment-ownership.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  asaasApiUrl,
  type AsaasApiConfig,
  resolveAsaasApiConfig,
} from "../_shared/asaas-environment.ts";
import { businessDateYmd } from "../_shared/business-date.ts";
import {
  claimFunnelEvent,
  completeFunnelEvent,
  sendFunnelWhatsAppMessage,
} from "../_shared/sales-funnel.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const ASAAS_WEBHOOK_TOKEN = Deno.env.get("ASAAS_WEBHOOK_TOKEN");
const ASAAS_API_KEY = Deno.env.get("ASAAS_API_KEY") || "";

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function requireAsaasApiConfig(): AsaasApiConfig {
  try {
    return resolveAsaasApiConfig(Deno.env.get("ASAAS_BASE_URL"));
  } catch {
    throw new HttpError(503, "Ambiente Asaas não configurado com segurança.");
  }
}

async function completeEvent(eventId: string, note: string | null = null) {
  const { error } = await supabaseAdmin.from("integration_webhook_events").update({
    status: "completed",
    error: note,
    processed_at: new Date().toISOString(),
  }).eq("provider", "asaas").eq("event_id", eventId);
  if (error) throw new Error(`Falha ao concluir evento Asaas: ${error.message}`);
}

async function reconcileSecondaryInstallment(remote: any, status: string, config: AsaasApiConfig) {
  const { data: local, error: readError } = await supabaseAdmin.from("payments")
    .select("id, company_id, student_id, asaas_customer_id, asaas_payment_id")
    .eq("asaas_payment_id", remote.id).maybeSingle();
  if (readError) throw new Error(`Falha ao consultar parcela local: ${readError.message}`);

  const orderId = secondaryInstallmentOrderId(remote);
  if (orderId) {
    const { data: order, error } = await supabaseAdmin.from("payments")
      .select("id, company_id, student_id, asaas_customer_id, asaas_payment_id, billing_type, installment_count")
      .eq("id", orderId).maybeSingle();
    if (error) throw new Error(`Falha ao localizar pedido da parcela: ${error.message}`);
    if (!order || order.asaas_payment_id === remote.id) {
      throw new HttpError(409, "Parcela Asaas sem pedido local vinculado.");
    }
    const path = order.asaas_payment_id
      ? `/payments/${encodeURIComponent(order.asaas_payment_id)}`
      : `/payments?externalReference=${encodeURIComponent(remote.externalReference)}&limit=100`;
    const response = await fetch(asaasApiUrl(config, path), {
      headers: { "User-Agent": "SETT-BNApp/1.0 (Supabase Edge; Asaas webhook)", access_token: ASAAS_API_KEY },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new HttpError(502, "Não foi possível verificar a primeira parcela no Asaas.");
    const body = await response.json();
    // The Asaas response can reach the webhook before the checkout persists
    // its provider ID. Verify the unique first charge without changing the order.
    const primary = order.asaas_payment_id ? body : Array.isArray(body?.data)
      ? uniquePrimaryCardCharge(body.data, remote.externalReference, order.asaas_customer_id, order.installment_count ?? 0)
      : null;
    if (!primary || !matchesSecondaryInstallmentOrder(remote, order, primary) ||
      (local && (local.company_id !== order.company_id || local.student_id !== order.student_id))) {
      throw new HttpError(409, "Parcela Asaas não pertence ao pedido local informado.");
    }
    // Finance projects the provider group even if only its first charge has a
    // local row. A secondary charge never grants or revokes an enrollment.
    if (!local) return;
  }
  // Preserve financial updates for verified legacy rows imported by Asaas ID
  // when the provider did not carry a SETT checkout reference.
  if (!local || !matchesLinkedSecondaryInstallment(remote, local)) {
    throw new HttpError(409, "Parcela sem vínculo local verificável.");
  }
  const { data: saved, error: updateError } = await supabaseAdmin.from("payments").update({ status })
    .eq("id", local.id).eq("company_id", local.company_id).eq("student_id", local.student_id)
    .eq("asaas_payment_id", local.asaas_payment_id).eq("asaas_customer_id", local.asaas_customer_id)
    .select("id").maybeSingle();
  if (updateError || saved?.id !== local.id) {
    throw new Error("Parcela local mudou durante a atualização; reprocessamento necessário.");
  }
}

async function claimEvent(eventId: string, eventType: string) {
  const { error } = await supabaseAdmin.from("integration_webhook_events").insert({
    provider: "asaas",
    event_id: eventId,
    event_type: eventType,
    status: "processing",
  });
  if (!error) return "claimed" as const;
  if (error.code !== "23505") throw new Error(`Falha ao registrar evento Asaas: ${error.message}`);

  const readEvent = async () => {
    const { data, error } = await supabaseAdmin.from("integration_webhook_events")
      .select("status, received_at")
      .eq("provider", "asaas")
      .eq("event_id", eventId)
      .maybeSingle();
    if (error) throw new Error(`Falha ao consultar evento Asaas: ${error.message}`);
    return data;
  };
  const existing = await readEvent();
  if (existing?.status === "completed") return "completed" as const;
  if (existing?.status !== "failed") return "processing" as const;

  // Advance the generation even when retries share a clock tick.
  const receivedAt = new Date(Math.max(Date.now(), Date.parse(existing.received_at) + 1)).toISOString();
  const { data: reopened, error: retryError } = await supabaseAdmin.from("integration_webhook_events").update({
    status: "processing",
    error: null,
    received_at: receivedAt,
    processed_at: null,
  }).eq("provider", "asaas")
    .eq("event_id", eventId)
    .eq("status", "failed")
    .eq("received_at", existing.received_at)
    .select("event_id")
    .maybeSingle();
  if (retryError) throw new Error(`Falha ao reabrir evento Asaas: ${retryError.message}`);
  if (reopened?.event_id === eventId) return "claimed" as const;

  const current = await readEvent();
  return current?.status === "completed" ? "completed" as const : "processing" as const;
}

async function createInvoice(asaasPaymentId: string, asaasConfig: AsaasApiConfig) {
  try {
    const today = businessDateYmd();
    const res = await fetch(asaasApiUrl(asaasConfig, "/invoices"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "SETT-BNApp/1.0 (Supabase Edge; Asaas webhook)",
        access_token: ASAAS_API_KEY,
      },
      body: JSON.stringify({
        payment: asaasPaymentId,
        serviceDescription: "Consultoria em educação física",
        observations: "Nota fiscal referente ao plano BN Performance Training",
        effectiveDate: today,
        municipalServiceId: "8446",
        municipalServiceCode: "8599-6/04",
        municipalServiceName: "8.02 - TREINAMENTO EM DESENVOLVIMENTO PROFISSIONAL E GERENCIAL",
        taxes: {
          retainIss: false,
          iss: 0,
          cofins: 0,
          csll: 0,
          inss: 0,
          ir: 0,
          pis: 0,
        },
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      const providerErrorCode = typeof data?.errors?.[0]?.code === "string"
        ? data.errors[0].code
        : null;
      console.error("Falha ao solicitar NFS-e no Asaas", {
        status: res.status,
        providerErrorCode,
      });
      return null;
    }
    console.log("NFS-e agendada com sucesso", {
      status: res.status,
      providerStatus: typeof data?.status === "string" ? data.status : null,
    });
    return data;
  } catch (err) {
    console.error("Falha ao criar NFS-e:", err);
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  let claimedEventId: string | null = null;
  let claimedFunnelEvent: { studentId: string; eventKey: string } | null = null;
  try {
    if (!ASAAS_WEBHOOK_TOKEN || !ASAAS_API_KEY) {
      throw new HttpError(503, "Asaas webhook is not configured");
    }

    const token = req.headers.get("asaas-access-token");
    if (token !== ASAAS_WEBHOOK_TOKEN) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const asaasConfig = requireAsaasApiConfig();

    const event = await req.json();
    const { event: eventType, payment } = event;

    if (!payment?.id) {
      console.log("No payment data in event, ignoring");
      return new Response(JSON.stringify({ received: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const asaasPaymentId = payment.id;
    const remotePaymentResponse = await fetch(asaasApiUrl(
      asaasConfig,
      `/payments/${encodeURIComponent(asaasPaymentId)}`,
    ), {
      headers: {
        "User-Agent": "SETT-BNApp/1.0 (Supabase Edge; Asaas webhook)",
        access_token: ASAAS_API_KEY,
      },
    });
    if (!remotePaymentResponse.ok) {
      throw new HttpError(502, `Falha ao confirmar pagamento no Asaas (HTTP ${remotePaymentResponse.status})`);
    }
    const remotePayment = await remotePaymentResponse.json();
    if (remotePayment?.id !== asaasPaymentId) throw new HttpError(400, "Pagamento Asaas divergente");
    const newStatus = asaasPaymentStatus(remotePayment);
    if (!newStatus) throw new HttpError(502, "Pagamento Asaas sem status.");
    const eventId = String(event.id || `${eventType}:${asaasPaymentId}:${newStatus}`);
    const eventClaim = await claimEvent(eventId, String(eventType || "payment"));
    if (eventClaim === "completed") {
      return new Response(JSON.stringify({ received: true, duplicate: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (eventClaim === "processing") {
      return new Response(JSON.stringify({ received: false, retry: true }), {
        status: 409,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    claimedEventId = eventId;
    console.log("Asaas webhook", JSON.stringify({ eventType, asaasPaymentId, newStatus }));

    if (isSecondaryCardInstallment(remotePayment)) {
      await reconcileSecondaryInstallment(remotePayment, newStatus, asaasConfig);
      await completeEvent(eventId);
      return new Response(JSON.stringify({ received: true, secondaryInstallment: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Update payment status in our database
    const { data: localPayment, error: paymentError } = await supabaseAdmin
      .from("payments")
      .update({ status: newStatus })
      .eq("asaas_payment_id", asaasPaymentId)
      .select("student_id, company_id, plan_id, enrollment_id")
      .maybeSingle();

    if (paymentError) {
      console.error("Error updating payment:", paymentError);
      throw new HttpError(409, "Pagamento confirmado no provedor, mas não encontrado localmente.");
    }
    if (!localPayment) {
      // A charge created outside SETT never gets a local row. Answering 409
      // would make Asaas resend it forever and hold the sequential queue.
      if (shouldIgnoreUnknownAsaasCharge(remotePayment)) {
        console.log("Asaas webhook ignored: charge not created by SETT", JSON.stringify({ asaasPaymentId }));
        await completeEvent(eventId, "ignored: charge not created by SETT");
        return new Response(JSON.stringify({ received: true, ignored: "not_sett_charge" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      throw new HttpError(409, "Pagamento confirmado no provedor, mas não encontrado localmente.");
    }

    const studentId = localPayment.student_id;
    const companyId = localPayment.company_id;
    const planId = localPayment.plan_id;
    if (!companyId) throw new Error("Pagamento sem empresa.");
    const isConfirmed = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(newStatus);

    // Handle status transitions
    if (isConfirmed) {
      if (!planId) throw new Error("Pagamento sem plano imutável; ciclo de ativação bloqueado.");
      const { data: lifecycleRows, error: lifecycleError } = await supabaseAdmin.rpc(
        "apply_paid_payment_lifecycle",
        {
          _student_id: studentId,
          _company_id: companyId,
          _plan_id: planId,
          _asaas_payment_id: asaasPaymentId,
          _business_date: businessDateYmd(),
          _assessment_due_date: null,
        },
      );
      if (lifecycleError) throw new Error(`Falha ao aplicar lifecycle do pagamento: ${lifecycleError.message}`);
      const lifecycle = Array.isArray(lifecycleRows) ? lifecycleRows[0] : lifecycleRows;
      const enrollmentId = lifecycle?.enrollment_id;
      const isFirstActivation = lifecycle?.first_activation === true;
      if (!enrollmentId) throw new Error("Pagamento confirmado sem matrícula local aplicada.");

      const { data: previousStudent } = await supabaseAdmin.from("students")
        .select("full_name, whatsapp, phone, country_code, company_id")
        .eq("id", studentId)
        .eq("company_id", companyId)
        .maybeSingle();
      if (!previousStudent?.company_id) throw new Error("Aluno sem empresa após aplicar pagamento.");

      const eventKey = `payment_lifecycle:${asaasPaymentId}`;
      const shouldApplyExternalEffects = await claimFunnelEvent(supabaseAdmin, {
        studentId,
        companyId,
        eventType: "payment_confirmed",
        eventKey,
        payload: { payment_id: asaasPaymentId, status: newStatus, plan_id: planId },
      });
      if (shouldApplyExternalEffects) claimedFunnelEvent = { studentId, eventKey };

      console.log(
        `Student ${studentId} activated after payment ${asaasPaymentId}`
      );

      if (shouldApplyExternalEffects) {
        // Emitir NFS-e automaticamente
        await createInvoice(asaasPaymentId, asaasConfig);

        if (isFirstActivation && previousStudent.full_name) {
        const { data: anamnesis } = await supabaseAdmin
          .from("student_anamneses")
          .select("id")
          .eq("student_id", studentId)
          .limit(1)
          .maybeSingle();
        const result = await sendFunnelWhatsAppMessage({
          admin: supabaseAdmin,
          studentId,
          companyId: previousStudent.company_id,
          fullName: previousStudent.full_name,
          phone: previousStudent.whatsapp || previousStudent.phone,
          countryCode: previousStudent.country_code,
          eventType: "assessment_instructions_sent",
          eventKey: `assessment_instructions:${asaasPaymentId}`,
          payload: {
            payment_id: asaasPaymentId,
            enrollment_id: enrollmentId,
            has_anamnesis: !!anamnesis,
          },
        });
        if (result.sent) {
          await supabaseAdmin.from("students").update({
            onboarding_instructions_sent_at: new Date().toISOString(),
          }).eq("id", studentId).eq("company_id", companyId);
        }
        }
      }
      if (shouldApplyExternalEffects && claimedFunnelEvent) {
        await completeFunnelEvent(
          supabaseAdmin,
          claimedFunnelEvent.studentId,
          claimedFunnelEvent.eventKey,
          "completed",
        );
        claimedFunnelEvent = null;
      }
    } else if (newStatus === "OVERDUE" || newStatus === "REFUNDED") {
      const { error } = await supabaseAdmin.rpc("apply_asaas_payment_reversal", {
        _asaas_payment_id: asaasPaymentId,
        _company_id: companyId,
        _expected_status: newStatus,
      });
      if (error) throw new Error(`Falha ao atualizar a matrícula da cobrança: ${error.message}`);
    }

    await completeEvent(eventId);

    return new Response(JSON.stringify({ received: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Webhook error:", error);
    const message = error instanceof Error ? error.message : "Erro interno";
    if (claimedFunnelEvent) {
      await completeFunnelEvent(
        supabaseAdmin,
        claimedFunnelEvent.studentId,
        claimedFunnelEvent.eventKey,
        "failed",
        message,
      );
    }
    if (claimedEventId) {
      await supabaseAdmin.from("integration_webhook_events").update({
        status: "failed",
        error: message.slice(0, 1000),
        processed_at: new Date().toISOString(),
      }).eq("provider", "asaas").eq("event_id", claimedEventId);
    }
    return new Response(JSON.stringify({ error: message }), {
      status: error instanceof HttpError ? error.status : 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
