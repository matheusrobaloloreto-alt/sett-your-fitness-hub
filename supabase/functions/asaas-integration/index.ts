import { uniquePrimaryCardCharge } from "../_shared/asaas-installment-webhook.ts";
import { asaasPaymentStatus } from "../_shared/asaas-payment-status.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { businessDateYmd } from "../_shared/business-date.ts";
import { effectiveBillingCountryCode, supportsAsaasBilling, foreignAsaasBillingProfile, ForeignBillingError, foreignPayerIdentitySnapshot } from "../_shared/fiscal-registration.ts";
import { assertInstallmentCountAllowed } from "../_shared/payment-installments.ts";
import { getCompanyProductSettings, type SettingsReadClient } from "../_shared/company-product-settings.ts";
import { requireCompanyFeature } from "../_shared/company-feature-entitlements.ts";
import { HttpError as FeatureHttpError } from "../_shared/tenant-auth.ts";
import {
  asaasApiUrl,
  type AsaasApiConfig,
  resolveAsaasApiConfig,
} from "../_shared/asaas-environment.ts";
import {
  claimFunnelEvent,
  completeFunnelEvent,
  sendFunnelWhatsAppMessage,
} from "../_shared/sales-funnel.ts";
import {
  ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT,
  ASAAS_FINANCIAL_PROJECTION_GROUP_PAGE_CAP,
  ASAAS_FINANCIAL_PROJECTION_LOCAL_LIMIT,
  buildFinancialProjection,
  normalizeAsaasFinancialPayment,
  type AsaasFinancialPayment,
  type LocalFinancialPayment,
} from "../_shared/asaas-financial-projection.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const ASAAS_API_KEY = Deno.env.get("ASAAS_API_KEY") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const FINANCIAL_PROJECTION_REQUEST_TIMEOUT_MS = 7000;
const FINANCIAL_PROJECTION_DEADLINE_MS = 25000;

const supabaseAdmin = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function domesticAsaasMobilePhone(student: Record<string, unknown>): string | undefined {
  if (!supportsAsaasBilling(effectiveBillingCountryCode(student))) return undefined;
  const contactIsBrazilian = String(student.country_code || "").toUpperCase() === "BR";
  let phone = String(student.billing_phone || (contactIsBrazilian ? student.whatsapp || student.phone : "") || "").replace(/\D/g, "");
  if (phone.startsWith("55") && (phone.length === 12 || phone.length === 13)) phone = phone.slice(2);
  const valid = phone.length === 10 || (phone.length === 11 && phone[2] === "9");
  return valid ? phone : undefined;
}

function billingField(student: Record<string, unknown>, billingKey: string, legacyKey: string): string {
  const billing = String(student[billingKey] || "").trim();
  if (billing) return billing;
  const contactIsBrazilian = String(student.country_code || "").trim().toUpperCase() === "BR";
  return contactIsBrazilian ? String(student[legacyKey] || "").trim() : "";
}

function resolveBrazilianBillingProfile(student: Record<string, unknown>) {
  if (!supportsAsaasBilling(effectiveBillingCountryCode(student))) {
    throw new HttpError(422, "Pagamento internacional não é processado automaticamente. Confirme um pagador brasileiro ou fale com a equipe.");
  }
  const profile = {
    name: billingField(student, "billing_name", "full_name"),
    email: billingField(student, "billing_email", "email"),
    cpfCnpj: billingField(student, "billing_cpf_cnpj", "cpf").replace(/\D/g, ""),
    postalCode: billingField(student, "billing_postal_code", "cep").replace(/\D/g, ""),
    address: billingField(student, "billing_address", "address"),
    addressNumber: billingField(student, "billing_address_number", "address_number"),
    province: billingField(student, "billing_neighborhood", "neighborhood"),
    mobilePhone: domesticAsaasMobilePhone(student),
  };
  if (!profile.name || ![11, 14].includes(profile.cpfCnpj.length) || profile.postalCode.length !== 8
    || !profile.address || !profile.addressNumber || !profile.province) {
    throw new HttpError(422, "Complete os dados brasileiros do pagador antes de gerar a cobrança.");
  }
  return profile;
}

function requireAsaasApiConfig(): AsaasApiConfig {
  try {
    return resolveAsaasApiConfig(Deno.env.get("ASAAS_BASE_URL"));
  } catch {
    throw new HttpError(503, "Ambiente Asaas não configurado com segurança.");
  }
}

async function asaasFetch(path: string, options: RequestInit = {}) {
  if (!ASAAS_API_KEY) throw new HttpError(503, "Integração Asaas não configurada no servidor.");
  const config = requireAsaasApiConfig();
  const res = await fetch(asaasApiUrl(config, path), {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": `SETT-BNApp/1.0 (Supabase Edge; ${config.environment})`,
      access_token: ASAAS_API_KEY,
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    const firstErr = data.errors?.[0];
    console.error("Asaas API error", {
      status: res.status,
      code: firstErr?.code || null,
      endpoint: path.split("?")[0],
    });
    const msg = firstErr
      ? `${firstErr.description || "Erro"}${firstErr.code ? ` (${firstErr.code})` : ""}`
      : data.message || `Erro na API do Asaas (HTTP ${res.status})`;
    throw new HttpError(res.status >= 500 ? 502 : 422, msg);
  }
  return data;
}

async function checkConnection() {
  const config = requireAsaasApiConfig();
  await asaasFetch("/customers?limit=1&offset=0");
  return {
    connected: true,
    environment: config.environment,
  };
}

async function requireAdminTenant(req: Request, body: any) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) throw new HttpError(401, "Unauthorized");

  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const token = authHeader.replace("Bearer ", "");
  const { data: claimsData, error: claimsError } = await anonClient.auth.getClaims(token);
  if (claimsError || !claimsData?.claims?.sub) throw new HttpError(401, "Unauthorized");
  const userId = claimsData.claims.sub as string;

  const roleResults = await Promise.all([
    supabaseAdmin.rpc("has_role", { _user_id: userId, _role: "master" }),
    supabaseAdmin.rpc("has_role", { _user_id: userId, _role: "admin" }),
    supabaseAdmin.rpc("has_role", { _user_id: userId, _role: "coordinator" }),
    supabaseAdmin.rpc("get_user_company_id", { _user_id: userId }),
  ]);
  const failedCheck = roleResults.find((result) => result.error);
  if (failedCheck?.error) {
    throw new HttpError(503, `Falha ao validar permissões: ${failedCheck.error.message}`);
  }
  const [{ data: hasMaster }, { data: hasAdmin }, { data: hasCoord }, { data: userCompanyId }] = roleResults;
  if (!hasMaster && !hasAdmin && !hasCoord) throw new HttpError(403, "Forbidden");

  let targetCompanyId = typeof body.companyId === "string" && body.companyId ? body.companyId : null;
  if (targetCompanyId && !UUID_RE.test(targetCompanyId)) throw new HttpError(400, "companyId inválido.");

  if (body.studentId) {
    if (!UUID_RE.test(body.studentId)) throw new HttpError(400, "studentId inválido.");
    const { data: student } = await supabaseAdmin
      .from("students")
      .select("company_id")
      .eq("id", body.studentId)
      .maybeSingle();
    if (!student?.company_id) throw new HttpError(404, "Aluno não encontrado.");
    if (targetCompanyId && targetCompanyId !== student.company_id) throw new HttpError(403, "Forbidden: student/company mismatch.");
    targetCompanyId = student.company_id;
  }

  if (body.paymentId) {
    const { data: payment } = await supabaseAdmin
      .from("payments")
      .select("company_id")
      .eq("asaas_payment_id", body.paymentId)
      .maybeSingle();
    if (!payment?.company_id) throw new HttpError(404, "Pagamento local não encontrado.");
    if (targetCompanyId && targetCompanyId !== payment.company_id) throw new HttpError(403, "Forbidden: payment/company mismatch.");
    targetCompanyId = payment.company_id;
  }

  if (!targetCompanyId) throw new HttpError(400, "Selecione uma empresa.");
  if (!hasMaster && targetCompanyId !== userCompanyId) throw new HttpError(403, "Forbidden: company mismatch.");
  return { companyId: targetCompanyId };
}

async function requireCheckoutToken(body: any, action: string) {
  const token = typeof body.checkoutToken === "string" ? body.checkoutToken : "";
  if (!UUID_RE.test(token)) throw new HttpError(401, "Link de pagamento inválido.");

  const { data: link, error: linkError } = await supabaseAdmin
    .from("public_payment_links")
    .select("id, student_id, company_id, expires_at, revoked_at, renewal_of_enrollment_id")
    .eq("token", token)
    .maybeSingle();
  if (linkError) throw new HttpError(500, `Falha ao validar link de pagamento: ${linkError.message}`);
  if (!link) throw new HttpError(401, "Link de pagamento inválido.");
  if (link.revoked_at || new Date(link.expires_at).getTime() <= Date.now()) {
    throw new HttpError(410, "Este link de pagamento expirou. Solicite um novo link ao seu treinador.");
  }

  if (body.studentId && body.studentId !== link.student_id) {
    throw new HttpError(403, "Forbidden: student mismatch.");
  }
  body.studentId = link.student_id;
  body.companyId = link.company_id;

  if (action === "get-pix-qrcode" || action === "get-payment-status") {
    if (typeof body.paymentId !== "string" || !body.paymentId) {
      throw new HttpError(400, "paymentId é obrigatório.");
    }
    const { data: payment, error: paymentError } = await supabaseAdmin
      .from("payments")
      .select("id")
      .eq("asaas_payment_id", body.paymentId)
      .eq("student_id", link.student_id)
      .eq("company_id", link.company_id)
      .maybeSingle();
    if (paymentError) throw new HttpError(500, `Falha ao validar pagamento: ${paymentError.message}`);
    if (!payment) throw new HttpError(403, "Pagamento não pertence a este link.");
  }

  const { error: touchError } = await supabaseAdmin
    .from("public_payment_links")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", link.id);
  if (touchError) console.error("asaas-integration: failed to touch checkout link", touchError);
  return link;
}

async function createCustomer(body: any) {
  const { studentId, name, email, cpfCnpj, mobilePhone, postalCode, address, addressNumber, province, cityName, state } = body;
  if (!studentId || !name || !cpfCnpj) {
    throw new Error("studentId, name e cpfCnpj são obrigatórios");
  }

  // Check if student already has asaas_customer_id
  const { data: student } = await supabaseAdmin
    .from("students")
    .select("asaas_customer_id, country_code, billing_country_code")
    .eq("id", studentId)
    .single();

  if (student && !supportsAsaasBilling(effectiveBillingCountryCode(student))) {
    throw new HttpError(422, "Use o checkout internacional para cadastrar ou conciliar este pagador estrangeiro.");
  }

  if (student?.asaas_customer_id) {
    return { customerId: student.asaas_customer_id };
  }

  const customerPayload: any = {
    name,
    email: email || undefined,
    cpfCnpj: cpfCnpj.replace(/\D/g, ""),
    mobilePhone: mobilePhone?.replace(/\D/g, "") || undefined,
    externalReference: studentId,
  };

  if (postalCode) customerPayload.postalCode = postalCode.replace(/\D/g, "");
  if (address) customerPayload.address = address;
  if (addressNumber) customerPayload.addressNumber = addressNumber;
  if (province) customerPayload.province = province;

  const customer = await asaasFetch("/customers", {
    method: "POST",
    body: JSON.stringify(customerPayload),
  });

  // Save asaas_customer_id on student
  await supabaseAdmin
    .from("students")
    .update({ asaas_customer_id: customer.id })
    .eq("id", studentId);

  return { customerId: customer.id };
}

// Customer outcomes remain reserved even when provider creation or its local ACK is uncertain.
class ForeignCustomerReconciliationError extends HttpError {
  constructor(message: string) { super(409, message); }
}

async function requireForeignPayerIdentityGuard() {
  const { data, error } = await supabaseAdmin.rpc("foreign_payer_identity_guard_ready");
  if (error || data !== true) throw new HttpError(503, "Proteção de identidade fiscal indisponível. Nenhuma operação do provedor foi iniciada.");
}

async function ensureForeignCustomer(studentId: string, student: any, profile: ReturnType<typeof foreignAsaasBillingProfile>) {
  await requireForeignPayerIdentityGuard();
  const reference = `sett-foreign:${student.company_id}:${studentId}`;
  const snapshot = foreignPayerIdentitySnapshot(student);
  if (!Number.isSafeInteger(student.billing_identity_revision) || student.billing_identity_revision < 0) {
    throw new ForeignCustomerReconciliationError("Revisão fiscal indisponível. Atualize o schema antes de habilitar este checkout.");
  }
  const reservationPayload = { payer_snapshot: snapshot, payer_revision: student.billing_identity_revision };
  // The INSERT trigger locks the same student row as profile UPDATE/DELETE and
  // validates this revision+identity before the provider GET or POST can begin.
  const { data: reserved, error: claimError } = await supabaseAdmin.from("student_funnel_events").insert({
    student_id: studentId, company_id: student.company_id,
    event_type: "asaas_foreign_customer_creation", event_key: reference,
    status: "processing", payload: reservationPayload,
  }).select("id, payload").maybeSingle();
  if (claimError && claimError.code !== "23505") {
    throw new ForeignCustomerReconciliationError("Não foi possível reservar esta revisão do pagador. Atualize o cadastro e concilie a tentativa anterior.");
  }
  let claim = reserved;
  if (claimError) {
    const { data, error } = await supabaseAdmin.from("student_funnel_events")
      .select("id, payload").eq("student_id", studentId).eq("company_id", student.company_id)
      .eq("event_key", reference).maybeSingle();
    if (error || !data) throw new ForeignCustomerReconciliationError("Reserva do pagador pendente de conciliação.");
    claim = data;
  }
  if (!claim?.id || !claim.payload?.payer_snapshot
    || Object.keys(snapshot).some(key => claim.payload.payer_snapshot[key] !== snapshot[key])) {
    throw new ForeignCustomerReconciliationError("A identidade reservada do pagador diverge do cadastro. Concilie antes de continuar.");
  }
  let customer;
  if (student.asaas_customer_id) {
    customer = await asaasFetch(`/customers/${student.asaas_customer_id}`);
  } else {
    const result = await asaasFetch(`/customers?externalReference=${encodeURIComponent(reference)}&limit=2&offset=0`);
    const matches = Array.isArray(result.data) ? result.data : [];
    if (matches.length > 1 || result.hasMore) throw new ForeignCustomerReconciliationError("Pagador estrangeiro duplicado; concilie o cadastro antes de continuar.");
    customer = matches[0];
    if (!customer) {
      // Only the caller that CREATED the claim may issue the initial POST.
      // Existing claims can recover via GET, never recreate an uncertain customer.
      if (claimError) throw new ForeignCustomerReconciliationError("O cadastro do pagador estrangeiro está sendo conciliado. Aguarde a confirmação antes de tentar novamente.");
      customer = await asaasFetch("/customers", {
        method: "POST", body: JSON.stringify({ ...profile, externalReference: reference }),
      });
    }
  }
  // Persist the observed provider receipt BEFORE validating/binding it. A stale
  // revision, deleted/moved row or mismatching customer must not lose this ID.
  if (customer?.id) {
    if (claim.payload.observed_customer_id && claim.payload.observed_customer_id !== customer.id) {
      throw new ForeignCustomerReconciliationError("Outro customer já foi observado para esta reserva. Conciliação necessária.");
    }
    const { data: receipt, error } = await supabaseAdmin.from("student_funnel_events")
      .update({ payload: { ...claim.payload, observed_customer_id: customer.id } })
      .eq("id", claim.id).eq("student_id", studentId).eq("company_id", student.company_id)
      .select("id").maybeSingle();
    if (error || !receipt) throw new ForeignCustomerReconciliationError("Customer observado; recibo local pendente de conciliação. Não recrie o cadastro.");
  }
  if (!customer?.id || customer.foreignCustomer !== true || customer.externalReference !== reference
    || customer.name !== profile.name || customer.email?.toLowerCase() !== profile.email.toLowerCase()) {
    throw new ForeignCustomerReconciliationError("O pagador Asaas existente diverge do cadastro estrangeiro. Concilie a identidade antes de continuar.");
  }
  // An acknowledged, revision-conditional row is mandatory before POST /payments.
  // The database claim guard keeps payer/tenant/delete changes fenced after ACK.
  let binding = supabaseAdmin.from("students").update({ asaas_customer_id: customer.id })
    .eq("id", studentId).eq("company_id", student.company_id);
  binding = binding.eq("billing_identity_revision", student.billing_identity_revision);
  binding = student.asaas_customer_id ? binding.eq("asaas_customer_id", student.asaas_customer_id) : binding.is("asaas_customer_id", null);
  for (const [key, value] of Object.entries(snapshot)) binding = value === null ? binding.is(key, null) : binding.eq(key, value);
  const { data: saved, error } = await binding.select("id, company_id, asaas_customer_id").maybeSingle();
  if (error || !saved || saved.id !== studentId || saved.company_id !== student.company_id || saved.asaas_customer_id !== customer.id) {
    throw new ForeignCustomerReconciliationError("Customer observado; revisão ou vínculo local mudou. Concilie a tentativa sem recriar o cadastro.");
  }
  student.asaas_customer_id = saved.asaas_customer_id;
  await completeFunnelEvent(supabaseAdmin, studentId, reference, "completed");
}

async function updateCustomer(body: any) {
  const { studentId, name, email, cpfCnpj, mobilePhone, postalCode, address, addressNumber, province } = body;
  if (!studentId) throw new Error("studentId é obrigatório");

  const { data: student } = await supabaseAdmin
    .from("students")
    .select("asaas_customer_id, country_code, billing_country_code")
    .eq("id", studentId)
    .single();

  if (student && !supportsAsaasBilling(effectiveBillingCountryCode(student))) {
    throw new HttpError(422, "Use o checkout internacional para cadastrar ou conciliar este pagador estrangeiro.");
  }

  if (!student?.asaas_customer_id) {
    throw new Error("Cliente Asaas não encontrado para este aluno.");
  }

  const payload: any = {};
  if (name) payload.name = name;
  if (email) payload.email = email;
  if (cpfCnpj) payload.cpfCnpj = cpfCnpj.replace(/\D/g, "");
  if (mobilePhone) payload.mobilePhone = mobilePhone.replace(/\D/g, "");
  if (postalCode) payload.postalCode = postalCode.replace(/\D/g, "");
  if (address) payload.address = address;
  if (addressNumber) payload.addressNumber = addressNumber;
  if (province) payload.province = province;

  const customer = await asaasFetch(`/customers/${student.asaas_customer_id}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });

  return { customerId: customer.id, updated: true };
}


// SECURITY: never trust a client-supplied amount. Derive the authoritative price from the plan
// in the DB (validated against the student's company). Public payment flows always send planId,
// so this fails closed when a plan/price cannot be resolved.
async function resolvePlanPrice(student: any, planId?: string) {
  const effectivePlanId = planId || student?.selected_plan_id;
  if (!effectivePlanId) {
    throw new Error("Plano não informado para o pagamento.");
  }
  const { data: plan } = await supabaseAdmin
    .from("plans")
    .select("id, name, price, duration_weeks, company_id, is_active, plan_kind")
    .eq("id", effectivePlanId)
    .maybeSingle();
  if (!plan || plan.price == null || !plan.is_active || plan.plan_kind !== "standard") {
    throw new Error("Plano inválido, inativo ou sem preço definido.");
  }
  if (plan.company_id && student?.company_id && plan.company_id !== student.company_id) {
    throw new Error("Plano não pertence à empresa do aluno.");
  }
  const price = Number(plan.price);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Plano sem valor de cobrança válido.");
  }
  return { ...plan, price };
}

const PAID_PAYMENT_STATUSES = new Set(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]);

type ExistingCheckoutPayment = {
  id: string;
  student_id?: string | null;
  company_id?: string | null;
  plan_id?: string | null;
  asaas_payment_id?: string | null;
  status?: string | null;
};

async function assertCheckoutCanStartPayment(
  token: string,
  studentId: string,
  companyId: string,
  planId: string,
  renewalOfEnrollmentId: string | null,
) {
  if (renewalOfEnrollmentId) {
    const { data: enrollment, error } = await supabaseAdmin.from("enrollments")
      .select("id").eq("id", renewalOfEnrollmentId)
      .eq("student_id", studentId).eq("company_id", companyId)
      .in("status", ["active", "awaiting_training", "awaiting_renewal"]).maybeSingle();
    if (error) throw new HttpError(500, "Falha ao verificar a matrícula de origem.");
    if (!enrollment) throw new HttpError(409, "Esta matrícula já foi substituída. Solicite um novo link.");

    const { data: outstanding, error: outstandingError } = await supabaseAdmin.from("payments")
      .select("id").eq("student_id", studentId).eq("company_id", companyId).eq("plan_id", planId)
      .like("checkout_request_key", "checkout:%:plan:%")
      .in("status", ["CREATING", "PENDING", "AWAITING_RISK_ANALYSIS", "AUTHORIZED"])
      .limit(1).maybeSingle();
    if (outstandingError) throw new HttpError(500, "Falha ao verificar cobranças anteriores.");
    if (outstanding) throw new HttpError(409, "Existe uma cobrança pendente para este plano. Concilie a tentativa anterior antes de renovar.");
    return;
  }

  // An original checkout can still replay its payment. Starting it with a different
  // method after that plan was paid must use a separate renewal link.
  const { data: paid, error } = await supabaseAdmin.from("payments")
    .select("id").eq("student_id", studentId).eq("company_id", companyId).eq("plan_id", planId)
    .like("checkout_request_key", `checkout:${token}:plan:${planId}:%`)
    .or("lifecycle_applied_at.not.is.null,status.in.(RECEIVED,CONFIRMED,RECEIVED_IN_CASH)")
    .limit(1).maybeSingle();
  if (error) throw new HttpError(500, "Falha ao verificar o pagamento anterior.");
  if (paid) throw new HttpError(409, "Este plano já foi pago neste link. Use o link de renovação para uma nova compra.");
}

function assertRenewalPaymentChoice(
  payment: { plan_id: string | null; billing_type: string | null; installment_count: number | null },
  planId: string,
  billingType: string,
  installments: number,
) {
  if (payment.plan_id !== planId || payment.billing_type !== billingType || payment.installment_count !== installments) {
    throw new HttpError(409, "Este link já tem uma cobrança de renovação. Retome usando o plano e a forma de pagamento originais.");
  }
}

function assertExistingPaymentScope(
  existingPayment: ExistingCheckoutPayment,
  expectedStudentId: string,
  expectedCompanyId: string | null,
): asserts existingPayment is ExistingCheckoutPayment & {
  student_id: string;
  company_id: string;
} {
  if (
    !existingPayment.student_id ||
    !existingPayment.company_id ||
    existingPayment.student_id !== expectedStudentId ||
    existingPayment.company_id !== expectedCompanyId
  ) {
    throw new HttpError(409, "A cobrança existente não pertence ao aluno e à empresa deste checkout.");
  }
}

async function applyExistingPaymentLifecycle(
  existingPayment: ExistingCheckoutPayment,
  providerPayment: { id?: string | null; status?: string | null },
  expectedStudentId: string,
  expectedCompanyId: string | null,
  expectedPlanId: string,
) {
  assertExistingPaymentScope(existingPayment, expectedStudentId, expectedCompanyId);

  const status = providerPayment.status || existingPayment.status || "";
  if (!PAID_PAYMENT_STATUSES.has(status)) return;
  if (!existingPayment.plan_id || existingPayment.plan_id !== expectedPlanId) {
    throw new HttpError(409, "Pagamento confirmado, mas o plano pago precisa de conciliação manual.");
  }

  const providerPaymentId = providerPayment.id || existingPayment.asaas_payment_id;
  if (!providerPaymentId) {
    throw new HttpError(409, "Pagamento confirmado sem identificador do provedor para conciliação.");
  }

  await applyPaymentStatusEffects(
    existingPayment.student_id,
    status,
    providerPaymentId,
    existingPayment.plan_id,
    existingPayment.company_id,
  );
}

async function assertPaymentPayerScope(providerPayment: any, student: any, foreign: boolean) {
  // Country changes must never replay an invoice belonging to the previous payer.
  if (!providerPayment.customer || providerPayment.customer !== student.asaas_customer_id) {
    throw new HttpError(409, "O pagador da cobrança anterior mudou. Concilie a cobrança antes de continuar.");
  }
  const customer = await asaasFetch(`/customers/${providerPayment.customer}`);
  if ((customer.foreignCustomer === true) !== foreign) {
    throw new HttpError(409, "O país fiscal da cobrança anterior mudou. Concilie a cobrança antes de continuar.");
  }
  if (foreign) {
    const profile = foreignAsaasBillingProfile(student, Deno.env.get("ASAAS_FOREIGN_CUSTOMERS_ENABLED"), requireAsaasApiConfig().environment);
    if (customer.externalReference !== `sett-foreign:${student.company_id}:${student.id}`
      || customer.name !== profile.name || customer.email?.toLowerCase() !== profile.email.toLowerCase()) {
      throw new HttpError(409, "A identidade do pagador da cobrança anterior mudou. Concilie a cobrança antes de continuar.");
    }
  }
}

async function createPayment(body: any, foreignHosted = false) {
  if (foreignHosted) await requireForeignPayerIdentityGuard();
  const { studentId, billingType, dueDate, description, planId } = body;
  if (!studentId || !billingType) {
    throw new Error("studentId e billingType são obrigatórios");
  }
  if (!foreignHosted && body.checkoutToken && billingType !== "PIX") {
    throw new HttpError(400, "O link público aceita somente de pagamento nesta operação.");
  }
  if (!(foreignHosted ? ["CREDIT_CARD"] : ["PIX", "BOLETO", "UNDEFINED"]).includes(billingType)) {
    throw new HttpError(400, "Forma de pagamento inválida.");
  }

  // Get customer id
  const { data: student } = await supabaseAdmin
    .from("students")
    .select("asaas_customer_id, company_id, selected_plan_id, full_name, email, cpf, phone, whatsapp, cep, address, address_number, neighborhood, city, state, country_code, billing_country_code, billing_name, billing_email, billing_cpf_cnpj, billing_postal_code, billing_address, billing_address_number, billing_neighborhood, billing_phone, billing_document_type, billing_document_number, billing_city, billing_state, billing_identity_revision")
    .eq("id", studentId)
    .single();

  if (!student) {
    throw new Error("Aluno não encontrado.");
  }
  if (body.companyId && student.company_id !== body.companyId) throw new HttpError(403, "Forbidden: student/company mismatch.");
  const billingProfile = foreignHosted
    ? foreignAsaasBillingProfile(student, Deno.env.get("ASAAS_FOREIGN_CUSTOMERS_ENABLED"), requireAsaasApiConfig().environment, body)
    : resolveBrazilianBillingProfile(student);

  // SECURITY: amount comes from the plan in the DB, never from the client body.
  const plan = await resolvePlanPrice(student, planId);
  const value = plan.price;
  const paymentDueDate = dueDate || businessDateYmd();
  const checkoutRequestKey = body.checkoutToken
    ? (body.renewalOfEnrollmentId
      ? `checkout:${body.checkoutToken}:renewal`
      : `checkout:${body.checkoutToken}:plan:${plan.id}:${billingType}${foreignHosted ? ":1" : ""}`)
    : null;

  // A retry in the same checkout/day must not create another de pagamento charge.
  if (checkoutRequestKey) {
    const { data: existingPayment, error: existingError } = await supabaseAdmin
      .from("payments")
      .select("id, student_id, company_id, plan_id, asaas_payment_id, status, invoice_url, billing_type, installment_count")
      .eq("checkout_request_key", checkoutRequestKey)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (existingError) throw new HttpError(500, `Falha ao verificar cobrança pendente: ${existingError.message}`);
    if (existingPayment && body.renewalOfEnrollmentId) {
      assertRenewalPaymentChoice(existingPayment, plan.id, billingType, 1);
    }
    if (existingPayment?.asaas_payment_id) {
      assertExistingPaymentScope(existingPayment, studentId, student.company_id);
      const providerPayment = await asaasFetch(`/payments/${existingPayment.asaas_payment_id}`);
      await assertPaymentPayerScope(providerPayment, { ...student, id: studentId }, foreignHosted);
      const { data: savedPayment, error: updateError } = await supabaseAdmin
        .from("payments")
        .update({
          status: asaasPaymentStatus(providerPayment) || existingPayment.status,
          invoice_url: providerPayment.invoiceUrl || existingPayment.invoice_url,
          asaas_invoice_url: providerPayment.invoiceUrl || existingPayment.invoice_url,
        })
        .eq("asaas_payment_id", existingPayment.asaas_payment_id)
        .eq("company_id", student.company_id)
        .select("status")
        .single();
      if (updateError) throw new HttpError(500, "Cobrança confirmada no provedor, mas pendente de conciliação local.");
      if (savedPayment.status === "PENDING" || PAID_PAYMENT_STATUSES.has(savedPayment.status)
        || (foreignHosted && ["AWAITING_RISK_ANALYSIS", "AUTHORIZED"].includes(savedPayment.status))) {
        await applyExistingPaymentLifecycle(
          existingPayment,
          { ...providerPayment, status: savedPayment.status },
          studentId,
          student.company_id,
          plan.id,
        );
        return {
          paymentId: existingPayment.asaas_payment_id,
          status: savedPayment.status,
          invoiceUrl: providerPayment.invoiceUrl || existingPayment.invoice_url,
          reused: true,
        };
      }
      if (foreignHosted || body.renewalOfEnrollmentId) {
        throw new HttpError(409, "A cobrança de renovação precisa ser revisada pela equipe antes de uma nova tentativa.");
      }
      const { error: releaseError } = await supabaseAdmin
        .from("payments")
        .update({ checkout_request_key: null })
        .eq("id", existingPayment.id)
        .eq("company_id", student.company_id);
      if (releaseError) throw new HttpError(500, "Falha ao liberar uma nova tentativa de pagamento.");
    } else if (existingPayment) {
      assertExistingPaymentScope(existingPayment, studentId, student.company_id);
      const reconciliation = await asaasFetch(
        `/payments?externalReference=${encodeURIComponent(`sett-payment:${existingPayment.id}`)}&limit=1&offset=0`,
      );
      const reconciled = Array.isArray(reconciliation?.data) ? reconciliation.data[0] : null;
      if (reconciled?.id) {
        await assertPaymentPayerScope(reconciled, { ...student, id: studentId }, foreignHosted);
        const { data: savedPayment, error: updateError } = await supabaseAdmin.from("payments").update({
          asaas_payment_id: reconciled.id,
          status: asaasPaymentStatus(reconciled) || existingPayment.status,
          invoice_url: reconciled.invoiceUrl || null,
          asaas_invoice_url: reconciled.invoiceUrl || null,
        }).eq("id", existingPayment.id).eq("company_id", student.company_id).select("status").single();
        if (updateError) throw new HttpError(500, "Cobrança confirmada no provedor, mas pendente de conciliação local.");
        await applyExistingPaymentLifecycle(
          existingPayment,
          { ...reconciled, status: savedPayment.status },
          studentId,
          student.company_id,
          plan.id,
        );
        return {
          paymentId: reconciled.id,
          status: savedPayment.status,
          invoiceUrl: reconciled.invoiceUrl || null,
          reconciled: true,
        };
      }
      if (foreignHosted) throw new HttpError(409, "A cobrança internacional anterior ainda está sendo conciliada.");
      throw new HttpError(409, "A cobrança Pix anterior ainda está sendo conciliada.");
    }
  }

  if (body.checkoutToken) {
    await assertCheckoutCanStartPayment(body.checkoutToken, studentId, student.company_id, plan.id, body.renewalOfEnrollmentId);
  }

  // Auto-create Asaas customer if missing
  if (!foreignHosted && !student.asaas_customer_id) {
    console.log(`[PAYMENT] Auto-creating Asaas customer for student ${studentId}`);
    const { customerId } = await createCustomer({
      studentId,
      ...billingProfile,
      cityName: student.city || undefined,
      state: student.state || undefined,
    });
    student.asaas_customer_id = customerId;
  } else if (!foreignHosted) {
    await updateCustomer({
      studentId,
      ...billingProfile,
    });
  }

  const { data: localOrder, error: orderError } = await supabaseAdmin.from("payments").insert({
    student_id: studentId,
    company_id: student.company_id || null,
    asaas_customer_id: student.asaas_customer_id,
    billing_type: billingType,
    payment_method: billingType,
    amount: Number(value),
    value: Number(value),
    status: "CREATING",
    due_date: paymentDueDate,
    installment_count: 1,
    notes: checkoutRequestKey,
    checkout_request_key: checkoutRequestKey,
    renewal_of_enrollment_id: body.renewalOfEnrollmentId ?? null,
    plan_id: plan.id,
    plan_name_snapshot: plan.name,
    plan_duration_weeks_snapshot: plan.duration_weeks,
  }).select("id").single();
  if (orderError || !localOrder) {
    if (orderError?.code === "23505") throw new HttpError(409, "A cobrança de pagamento já está em processamento.");
    throw new HttpError(500, "Falha ao preparar cobrança de pagamento.");
  }

  let payment: any;
  try {
    // Reserve the unique local order BEFORE any foreign customer side effect.
    if (foreignHosted) {
      await ensureForeignCustomer(studentId, student, billingProfile as ReturnType<typeof foreignAsaasBillingProfile>);
      const { data: linkedOrder, error: customerLinkError } = await supabaseAdmin.from("payments")
        .update({ asaas_customer_id: student.asaas_customer_id }).eq("id", localOrder.id)
        .eq("company_id", student.company_id).eq("student_id", studentId)
        .select("id").maybeSingle();
      if (customerLinkError || !linkedOrder) throw new ForeignCustomerReconciliationError("Falha ao confirmar o vínculo do pagador com a cobrança local.");
    }
    payment = await asaasFetch("/payments", {
      method: "POST",
      body: JSON.stringify({
        customer: student.asaas_customer_id,
        billingType,
        value: Number(value),
        dueDate: paymentDueDate,
        description: description || "Plano BN Performance Training",
        externalReference: `sett-payment:${localOrder.id}`,
      }),
    });
  } catch (error) {
    const isDefinitiveFailure = error instanceof HttpError && error.status < 500
      && !(error instanceof ForeignCustomerReconciliationError);
    await supabaseAdmin.from("payments").update({
      status: isDefinitiveFailure ? "FAILED" : "RECONCILIATION_PENDING",
      checkout_request_key: isDefinitiveFailure ? null : checkoutRequestKey,
    }).eq("id", localOrder.id);
    throw error;
  }

  const { data: savedPayment, error: updateError } = await supabaseAdmin.from("payments").update({
    asaas_payment_id: payment.id,
    status: asaasPaymentStatus(payment) || "PENDING",
    due_date: payment.dueDate || paymentDueDate,
    asaas_invoice_url: payment.invoiceUrl || null,
    invoice_url: payment.invoiceUrl || null,
  }).eq("id", localOrder.id).select("status").single();
  if (updateError) throw new HttpError(500, "Cobrança de pagamento criada, mas pendente de conciliação local.");

  // Ativar aluno automaticamente se pagamento já confirmado
  if (PAID_PAYMENT_STATUSES.has(savedPayment.status)) {
    await applyPaymentStatusEffects(studentId, savedPayment.status, payment.id, plan.id);
  }

  return {
    paymentId: payment.id,
    status: savedPayment.status,
    invoiceUrl: payment.invoiceUrl,
  };
}

async function getPixQrCode(body: any) {
  const { paymentId } = body;
  if (!paymentId) throw new Error("paymentId é obrigatório");

  const { data: localPayment, error: paymentError } = await supabaseAdmin.from("payments")
    .select("billing_type").eq("asaas_payment_id", paymentId).maybeSingle();
  if (paymentError || !localPayment || localPayment.billing_type !== "PIX") {
    throw new HttpError(422, "Esta cobrança não permite pagamento via Pix.");
  }

  const data = await asaasFetch(`/payments/${paymentId}/pixQrCode`);
  if (!data?.encodedImage || !data?.payload) {
    throw new HttpError(502, "O Asaas não retornou um QR Code Pix válido.");
  }
  const { error: updateError } = await supabaseAdmin
    .from("payments")
    .update({
      asaas_pix_qr_code: data.encodedImage,
      asaas_pix_payload: data.payload,
    })
    .eq("asaas_payment_id", paymentId);
  if (updateError) console.error("Falha ao persistir QR Code Pix:", updateError.message);
  return {
    encodedImage: data.encodedImage,
    payload: data.payload,
    expirationDate: data.expirationDate,
  };
}

async function createCardPayment(body: any) {
  const {
    studentId,
    dueDate,
    description,
    creditCard,
    creditCardHolderInfo,
    remoteIp,
    installmentCount,
    planId,
  } = body;

  if (!studentId || !creditCard || !creditCardHolderInfo) {
    throw new Error("Dados incompletos para pagamento com cartão");
  }

  const { data: student } = await supabaseAdmin
    .from("students")
    .select("asaas_customer_id, company_id, selected_plan_id, full_name, email, cpf, phone, whatsapp, cep, address, address_number, neighborhood, city, state, country_code, billing_country_code, billing_name, billing_email, billing_cpf_cnpj, billing_postal_code, billing_address, billing_address_number, billing_neighborhood, billing_phone")
    .eq("id", studentId)
    .single();

  if (!student) {
    throw new Error("Aluno não encontrado.");
  }
  const billingProfile = resolveBrazilianBillingProfile(student);

  // SECURITY: amount comes from the plan in the DB, never from the client body.
  const plan = await resolvePlanPrice(student, planId);
  const value = plan.price;
  const allowedInstallmentCount = assertInstallmentCountAllowed(
    installmentCount,
    Number(plan.duration_weeks || 0),
    (await getCompanyProductSettings(supabaseAdmin as unknown as SettingsReadClient, student.company_id)).business,
  );
  const checkoutRequestKey = body.checkoutToken
    ? (body.renewalOfEnrollmentId
      ? `checkout:${body.checkoutToken}:renewal`
      : `checkout:${body.checkoutToken}:plan:${plan.id}:CREDIT_CARD:${allowedInstallmentCount}`)
    : null;

  if (checkoutRequestKey) {
    const { data: existingPayment, error: existingError } = await supabaseAdmin
      .from("payments")
      .select("id, student_id, company_id, plan_id, asaas_payment_id, status, invoice_url, billing_type, installment_count")
      .eq("checkout_request_key", checkoutRequestKey)
      .maybeSingle();
    if (existingError) throw new HttpError(500, "Falha ao verificar tentativa de pagamento.");
    if (existingPayment && body.renewalOfEnrollmentId) {
      assertRenewalPaymentChoice(existingPayment, plan.id, "CREDIT_CARD", allowedInstallmentCount);
    }
    if (existingPayment?.asaas_payment_id) {
      assertExistingPaymentScope(existingPayment, studentId, student.company_id);
      const providerPayment = await asaasFetch(`/payments/${existingPayment.asaas_payment_id}`);
      await assertPaymentPayerScope(providerPayment, { ...student, id: studentId }, false);
      const { data: savedPayment, error: updateError } = await supabaseAdmin.from("payments").update({
        status: asaasPaymentStatus(providerPayment) || existingPayment.status,
        invoice_url: providerPayment.invoiceUrl || existingPayment.invoice_url,
        asaas_invoice_url: providerPayment.invoiceUrl || existingPayment.invoice_url,
      }).eq("id", existingPayment.id).eq("company_id", student.company_id).select("status").single();
      if (updateError) throw new HttpError(500, "Pagamento confirmado no provedor, mas pendente de conciliação local.");
      await applyExistingPaymentLifecycle(
        existingPayment,
        { ...providerPayment, status: savedPayment.status },
        studentId,
        student.company_id,
        plan.id,
      );
      return {
        paymentId: existingPayment.asaas_payment_id,
        status: savedPayment.status,
        invoiceUrl: providerPayment.invoiceUrl || existingPayment.invoice_url,
        reused: true,
      };
    }
    if (existingPayment) {
      assertExistingPaymentScope(existingPayment, studentId, student.company_id);
      const externalReference = `sett-payment:${existingPayment.id}`;
      const reconciliation = await asaasFetch(
        `/payments?externalReference=${encodeURIComponent(externalReference)}&limit=100&offset=0`,
      );
      const reconciled = Array.isArray(reconciliation?.data)
        ? uniquePrimaryCardCharge<any>(reconciliation.data, externalReference, student.asaas_customer_id, allowedInstallmentCount)
        : null;
      if (reconciled?.id) {
        await assertPaymentPayerScope(reconciled, { ...student, id: studentId }, false);
        const { data: savedPayment, error: updateError } = await supabaseAdmin.from("payments").update({
          asaas_payment_id: reconciled.id,
          status: asaasPaymentStatus(reconciled) || existingPayment.status,
          invoice_url: reconciled.invoiceUrl || null,
          asaas_invoice_url: reconciled.invoiceUrl || null,
        }).eq("id", existingPayment.id).eq("company_id", student.company_id).select("status").single();
        if (updateError) throw new HttpError(500, "Pagamento confirmado no provedor, mas pendente de conciliação local.");
        await applyExistingPaymentLifecycle(
          existingPayment,
          { ...reconciled, status: savedPayment.status },
          studentId,
          student.company_id,
          plan.id,
        );
        return {
          paymentId: reconciled.id,
          status: savedPayment.status,
          invoiceUrl: reconciled.invoiceUrl || null,
          reconciled: true,
        };
      }
      throw new HttpError(409, "Este pagamento ainda está sendo conciliado. Aguarde antes de tentar novamente.");
    }
  }

  if (body.checkoutToken) {
    await assertCheckoutCanStartPayment(body.checkoutToken, studentId, student.company_id, plan.id, body.renewalOfEnrollmentId);
  }

  // Auto-create Asaas customer if missing
  if (!student.asaas_customer_id) {
    console.log(`[CARD] Auto-creating Asaas customer for student ${studentId}`);
    const { customerId } = await createCustomer({
      studentId,
      ...billingProfile,
    });
    student.asaas_customer_id = customerId;
  } else {
    await updateCustomer({
      studentId,
      ...billingProfile,
    });
  }

  const { data: localOrder, error: orderError } = await supabaseAdmin
    .from("payments")
    .insert({
      student_id: studentId,
      company_id: student.company_id || null,
      asaas_customer_id: student.asaas_customer_id,
      billing_type: "CREDIT_CARD",
      payment_method: "CREDIT_CARD",
      amount: Number(value),
      value: Number(value),
      status: "CREATING",
      due_date: dueDate || businessDateYmd(),
      installment_count: allowedInstallmentCount,
      checkout_request_key: checkoutRequestKey,
      renewal_of_enrollment_id: body.renewalOfEnrollmentId ?? null,
      plan_id: plan.id,
      plan_name_snapshot: plan.name,
      plan_duration_weeks_snapshot: plan.duration_weeks,
    })
    .select("id")
    .single();
  if (orderError || !localOrder) {
    if (orderError?.code === "23505") {
      throw new HttpError(409, "Este pagamento já está em processamento.");
    }
    throw new HttpError(500, "Falha ao preparar pagamento com cartão.");
  }

  const paymentPayload: any = {
    customer: student.asaas_customer_id,
    billingType: "CREDIT_CARD",
    dueDate: dueDate || businessDateYmd(),
    description: description || "Plano BN Performance Training",
    externalReference: `sett-payment:${localOrder.id}`,
    creditCard: {
      holderName: creditCard.holderName,
      number: creditCard.number.replace(/\D/g, ""),
      expiryMonth: creditCard.expiryMonth,
      expiryYear: creditCard.expiryYear,
      ccv: creditCard.ccv,
    },
    creditCardHolderInfo: {
      name: creditCardHolderInfo.name,
      email: creditCardHolderInfo.email,
      cpfCnpj: creditCardHolderInfo.cpfCnpj?.replace(/\D/g, ""),
      postalCode: creditCardHolderInfo.postalCode?.replace(/\D/g, ""),
      addressNumber: (creditCardHolderInfo.addressNumber || "").toString().trim() || undefined,
      address: creditCardHolderInfo.address || undefined,
      province: creditCardHolderInfo.province || undefined,
      phone: creditCardHolderInfo.phone?.replace(/\D/g, "") || undefined,
    },
    remoteIp: remoteIp || undefined,
  };

  if (allowedInstallmentCount > 1) {
    paymentPayload.installmentCount = allowedInstallmentCount;
    paymentPayload.totalValue = Number(value);
  } else {
    paymentPayload.value = Number(value);
  }

  let payment: any;
  try {
    payment = await asaasFetch("/payments", {
      method: "POST",
      body: JSON.stringify(paymentPayload),
    });
  } catch (error) {
    const isDefinitiveFailure = error instanceof HttpError && error.status < 500
      && !(error instanceof ForeignCustomerReconciliationError);
    await supabaseAdmin.from("payments").update({
      status: isDefinitiveFailure ? "FAILED" : "RECONCILIATION_PENDING",
      checkout_request_key: isDefinitiveFailure ? null : checkoutRequestKey,
    }).eq("id", localOrder.id);
    throw error;
  }

  const { data: savedPayment, error: updateError } = await supabaseAdmin.from("payments").update({
    asaas_payment_id: payment.id,
    status: asaasPaymentStatus(payment) || "PENDING",
    due_date: payment.dueDate || dueDate || businessDateYmd(),
    asaas_invoice_url: payment.invoiceUrl || null,
    invoice_url: payment.invoiceUrl || null,
  }).eq("id", localOrder.id).select("status").single();
  if (updateError) throw new HttpError(500, "Pagamento criado, mas pendente de conciliação local.");

  // Ativar aluno automaticamente se pagamento já confirmado
  if (PAID_PAYMENT_STATUSES.has(savedPayment.status)) {
    await applyPaymentStatusEffects(studentId, savedPayment.status, payment.id, plan.id);
  }

  return {
    paymentId: payment.id,
    status: savedPayment.status,
    invoiceUrl: payment.invoiceUrl,
  };
}

async function createInvoice(body: any) {
  const { paymentId } = body;
  if (!paymentId) throw new Error("paymentId é obrigatório");

  const { data: localPayment } = await supabaseAdmin
    .from("payments")
    .select("student_id")
    .eq("asaas_payment_id", paymentId)
    .single();

  if (localPayment?.student_id) {
    const { data: student } = await supabaseAdmin
      .from("students")
      .select("id, asaas_customer_id, full_name, email, phone, whatsapp, cpf, cep, address, address_number, neighborhood, country_code, billing_country_code, billing_name, billing_email, billing_postal_code, billing_address, billing_address_number, billing_neighborhood, billing_phone")
      .eq("id", localPayment.student_id)
      .single();

    if (student && !supportsAsaasBilling(effectiveBillingCountryCode(student))) {
      throw new HttpError(422, "A emissão automática de NFS-e está disponível apenas para cadastros brasileiros.");
    }

    if (student?.asaas_customer_id) {
      const normalizedCep = billingField(student, "billing_postal_code", "cep").replace(/\D/g, "");
      const normalizedPhone = domesticAsaasMobilePhone(student);
      const billingAddress = billingField(student, "billing_address", "address");
      const billingAddressNumber = billingField(student, "billing_address_number", "address_number");
      const billingNeighborhood = billingField(student, "billing_neighborhood", "neighborhood");

      if (!billingAddress || !billingAddressNumber || !billingNeighborhood || normalizedCep.length !== 8) {
        throw new Error(
          "Dados de endereço incompletos para emissão de nota. Preencha Rua, Número, Bairro e CEP válido (8 dígitos)."
        );
      }

      await updateCustomer({
        studentId: student.id,
        name: billingField(student, "billing_name", "full_name"),
        email: billingField(student, "billing_email", "email") || undefined,
        mobilePhone: normalizedPhone || undefined,
        postalCode: normalizedCep,
        address: billingAddress,
        addressNumber: billingAddressNumber,
        province: billingNeighborhood,
      });
    }
  }

  const invoice = await asaasFetch("/invoices", {
    method: "POST",
    body: JSON.stringify({
      payment: paymentId,
      serviceDescription: "Consultoria em educação física",
      observations: "Nota fiscal referente ao plano BN Performance Training",
      effectiveDate: businessDateYmd(),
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

  // Save invoice status on the payment record
  await supabaseAdmin
    .from("payments")
    .update({ invoice_status: invoice.status || "SCHEDULED" })
    .eq("asaas_payment_id", paymentId);

  return {
    invoiceId: invoice.id,
    status: invoice.status,
  };
}

async function applyPaymentStatusEffects(
  studentId: string,
  paymentStatus: string,
  asaasPaymentId?: string,
  planId?: string,
  expectedCompanyId?: string,
) {
  console.log(`[PAYMENT] Aplicando status ${paymentStatus} para aluno ${studentId} (planId: ${planId || 'none'})`);

  const { data: scopedStudent } = await supabaseAdmin
    .from("students")
    .select("company_id")
    .eq("id", studentId)
    .maybeSingle();
  if (!scopedStudent?.company_id) throw new Error("Aluno sem empresa para aplicar pagamento.");
  if (expectedCompanyId && expectedCompanyId !== scopedStudent.company_id) {
    throw new Error("Pagamento e aluno pertencem a empresas diferentes.");
  }
  const companyId = scopedStudent.company_id;

  if (
    paymentStatus === "RECEIVED" ||
    paymentStatus === "CONFIRMED" ||
    paymentStatus === "RECEIVED_IN_CASH"
  ) {
    if (!planId) throw new Error("Pagamento confirmado sem snapshot imutável do plano.");
    const lifecycleEventKey = asaasPaymentId ? `payment_lifecycle:${asaasPaymentId}` : null;
    try {
    if (!asaasPaymentId) throw new Error("Pagamento confirmado sem identificador do provedor.");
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

    if (lifecycleEventKey) {
      const claimed = await claimFunnelEvent(supabaseAdmin, {
        studentId,
        companyId,
        eventType: "payment_confirmed",
        eventKey: lifecycleEventKey,
        payload: { payment_id: asaasPaymentId, status: paymentStatus, plan_id: planId || null },
      });
      if (!claimed) return;
    }

    if (asaasPaymentId) {
      try {
        await createInvoice({ paymentId: asaasPaymentId });
      } catch (error) {
        console.error("Erro ao emitir NFS-e:", error);
      }
    }

    if (
      isFirstActivation &&
      asaasPaymentId &&
      previousStudent?.company_id &&
      previousStudent.full_name
    ) {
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
          }).eq("id", studentId).eq("company_id", previousStudent.company_id);
      }
    }

      if (lifecycleEventKey) {
        await completeFunnelEvent(supabaseAdmin, studentId, lifecycleEventKey, "completed");
      }
      return;
    } catch (error) {
      if (lifecycleEventKey) {
        await completeFunnelEvent(
          supabaseAdmin,
          studentId,
          lifecycleEventKey,
          "failed",
          error instanceof Error ? error.message : "Falha ao aplicar pagamento.",
        );
      }
      throw error;
    }
  }

  if (asaasPaymentId && (paymentStatus === "OVERDUE" || paymentStatus === "REFUNDED")) {
    const { error } = await supabaseAdmin.rpc("apply_asaas_payment_reversal", {
      _asaas_payment_id: asaasPaymentId,
      _company_id: companyId,
      _expected_status: paymentStatus,
    });
    if (error) throw new Error(`Falha ao atualizar a matrícula da cobrança: ${error.message}`);
  }
}

async function getPaymentStatus(body: any) {
  const { paymentId } = body;
  if (!paymentId) throw new Error("paymentId é obrigatório");

  const { data: paymentScope, error: scopeError } = await supabaseAdmin.from("payments")
    .select("student_id, company_id").eq("asaas_payment_id", paymentId).eq("company_id", body.companyId).maybeSingle();
  if (scopeError || !paymentScope || (body.studentId && body.studentId !== paymentScope.student_id)) {
    throw new HttpError(503, "Não foi possível conferir o escopo local da cobrança.");
  }
  const { data: payer, error: payerError } = await supabaseAdmin.from("students")
    .select("country_code, billing_country_code").eq("id", paymentScope.student_id).eq("company_id", paymentScope.company_id).maybeSingle();
  if (payerError || !payer) throw new HttpError(503, "Não foi possível conferir o pagador da cobrança.");
  if (!supportsAsaasBilling(effectiveBillingCountryCode(payer))) await requireForeignPayerIdentityGuard();
  const payment = await asaasFetch(`/payments/${paymentId}`);

  // Update local payment status + installment count if available
  const providerStatus = asaasPaymentStatus(payment);
  if (!providerStatus) throw new HttpError(502, "Pagamento Asaas sem status.");
  const updateData: any = { status: providerStatus };
  if (payment.installmentCount && payment.installmentCount > 1) {
    updateData.installment_count = payment.installmentCount;
  }
  const { data: localPayment, error: paymentError } = await supabaseAdmin
    .from("payments")
    .update(updateData)
    .eq("asaas_payment_id", paymentId)
    .select("student_id, company_id, plan_id, status")
    .single();

  if (paymentError) {
    console.error("Erro ao atualizar pagamento no fallback:", paymentError);
    throw new HttpError(500, "Não foi possível conferir o estado da cobrança no SETT.");
  }

  const status = localPayment.status;
  if (localPayment.student_id) {
    const confirmedStatus = PAID_PAYMENT_STATUSES.has(status);
    if (confirmedStatus && !localPayment.plan_id) {
      throw new HttpError(409, "Pagamento confirmado, mas o plano pago precisa de conciliação manual.");
    }
    await applyPaymentStatusEffects(
      localPayment.student_id,
      status,
      paymentId,
      localPayment.plan_id || undefined,
      localPayment.company_id || undefined,
    );
  }

  return {
    status,
    value: payment.value,
    billingType: payment.billingType,
    invoiceUrl: payment.invoiceUrl,
  };
}

function safeProviderFailure(error: unknown) {
  return {
    status: error instanceof HttpError ? error.status : 500,
    code: error instanceof HttpError ? "provider_request_failed" : "internal_request_failed",
  };
}

async function fetchAsaasPaymentsByCustomer(customerId: string, deadlineAt: number): Promise<AsaasFinancialPayment[]> {
  const payments: AsaasFinancialPayment[] = [];
  let offset = 0;
  let hasMore = true;

  for (let page = 0; hasMore && page < ASAAS_FINANCIAL_PROJECTION_GROUP_PAGE_CAP; page++) {
    const data = await financialProjectionAsaasGet(
      `/payments?customer=${encodeURIComponent(customerId)}&limit=${ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT}&offset=${offset}`,
      deadlineAt,
    );
    if (!Array.isArray(data?.data) || typeof data?.hasMore !== "boolean") {
      throw new HttpError(409, "Snapshot financeiro indisponível: contrato de paginação Asaas inválido.");
    }
    const rows = data.data;
    payments.push(...rows.map((row: Record<string, unknown>) => normalizeAsaasFinancialPayment(row)));
    if (data?.hasMore === true && rows.length < ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT) {
      throw new HttpError(409, "Snapshot financeiro indisponível: paginação Asaas inconsistente.");
    }
    hasMore = data?.hasMore === true;
    offset += ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT;
  }

  if (hasMore) {
    throw new HttpError(409, "Snapshot financeiro indisponível: paginação Asaas excedeu o limite seguro.");
  }

  return payments;
}

async function fetchAsaasInstallmentPayments(installmentId: string, deadlineAt: number): Promise<AsaasFinancialPayment[]> {
  const payments: AsaasFinancialPayment[] = [];
  let offset = 0;
  let hasMore = true;

  for (let page = 0; hasMore && page < ASAAS_FINANCIAL_PROJECTION_GROUP_PAGE_CAP; page++) {
    const data = await financialProjectionAsaasGet(
      `/installments/${encodeURIComponent(installmentId)}/payments?limit=${ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT}&offset=${offset}`,
      deadlineAt,
    );
    if (!Array.isArray(data?.data) || typeof data?.hasMore !== "boolean") {
      throw new HttpError(409, "Snapshot financeiro indisponível: contrato de paginação de grupo Asaas inválido.");
    }
    const rows = data.data;
    payments.push(...rows.map((row: Record<string, unknown>) => normalizeAsaasFinancialPayment(row)));
    if (data?.hasMore === true && rows.length < ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT) {
      throw new HttpError(409, "Snapshot financeiro indisponível: paginação de grupo Asaas inconsistente.");
    }
    hasMore = data?.hasMore === true;
    offset += ASAAS_FINANCIAL_PROJECTION_GROUP_LIMIT;
  }

  if (hasMore) {
    throw new HttpError(409, "Snapshot financeiro indisponível: grupo parcelado excedeu o limite seguro.");
  }

  return payments;
}

async function financialProjectionAsaasGet(path: string, deadlineAt: number) {
  if (Date.now() >= deadlineAt) {
    throw new HttpError(503, "Snapshot financeiro indisponível: tempo limite atingido.");
  }
  if (!ASAAS_API_KEY) throw new HttpError(503, "Integração Asaas não configurada no servidor.");

  const config = requireAsaasApiConfig();
  const remainingMs = Math.max(1, deadlineAt - Date.now());
  const timeoutMs = Math.min(FINANCIAL_PROJECTION_REQUEST_TIMEOUT_MS, remainingMs);
  const signal = AbortSignal.timeout(timeoutMs);

  let res: Response;
  try {
    res = await fetch(asaasApiUrl(config, path), {
      method: "GET",
      signal,
      headers: {
        "Content-Type": "application/json",
        "User-Agent": `SETT-BNApp/1.0 (Supabase Edge; ${config.environment})`,
        access_token: ASAAS_API_KEY,
      },
    });
  } catch (error) {
    if ((error as Error)?.name === "TimeoutError" || (error as Error)?.name === "AbortError") {
      throw new HttpError(503, "Snapshot financeiro indisponível: timeout no provedor.");
    }
    throw error;
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const firstErr = data?.errors?.[0];
    console.error("financial projection Asaas API error", {
      status: res.status,
      code: firstErr?.code || null,
      endpoint: path.split("?")[0],
    });
    throw new HttpError(res.status >= 500 ? 502 : 409, "Snapshot financeiro indisponível: erro no provedor.");
  }
  return data;
}

function validateProviderPaymentScope(
  providerPayment: AsaasFinancialPayment,
  localPayment: LocalFinancialPayment | undefined,
) {
  if (!localPayment || providerPayment.id !== localPayment.asaas_payment_id) {
    throw new HttpError(409, "Snapshot financeiro indisponível: pagamento Asaas divergente.");
  }
  if (!localPayment.asaas_customer_id) {
    throw new HttpError(409, "Snapshot financeiro indisponível: cliente local ausente.");
  }
  if (providerPayment.customer !== localPayment.asaas_customer_id) {
    throw new HttpError(409, "Snapshot financeiro indisponível: cliente Asaas divergente.");
  }
}

function validateProviderGroupScope(
  groupId: string,
  groupPayments: AsaasFinancialPayment[],
  expectedCustomerId: string,
) {
  if (groupPayments.length === 0) throw new HttpError(409, "Snapshot financeiro indisponível: grupo Asaas vazio.");
  const seen = new Set<string>();
  for (const payment of groupPayments) {
    if (!payment.id || seen.has(payment.id)) {
      throw new HttpError(409, "Snapshot financeiro indisponível: grupo Asaas duplicado.");
    }
    seen.add(payment.id);
    if (payment.installment !== groupId) {
      throw new HttpError(409, "Snapshot financeiro indisponível: grupo Asaas divergente.");
    }
    if (payment.customer !== expectedCustomerId) {
      throw new HttpError(409, "Snapshot financeiro indisponível: cliente do grupo Asaas divergente.");
    }
  }
}

async function getFinancialProjection(body: any) {
  const companyId = body.companyId;
  if (!companyId || !UUID_RE.test(companyId)) throw new HttpError(400, "companyId inválido.");
  const deadlineAt = Date.now() + FINANCIAL_PROJECTION_DEADLINE_MS;

  const { data: localRows, error: localError } = await supabaseAdmin
    .from("payments")
    .select("id, student_id, company_id, asaas_payment_id, asaas_customer_id, billing_type, installment_count, invoice_status, status, value, due_date, created_at")
    .eq("company_id", companyId)
    .eq("billing_type", "CREDIT_CARD")
    .order("created_at", { ascending: false })
    .limit(ASAAS_FINANCIAL_PROJECTION_LOCAL_LIMIT);

  if (localError) throw new HttpError(500, `Falha ao ler pagamentos locais: ${localError.message}`);

  const localPayments = (localRows || []) as LocalFinancialPayment[];
  const paymentsMissingCustomer = localPayments.filter((payment) => !payment.asaas_customer_id && payment.student_id);
  if (paymentsMissingCustomer.length > 0) {
    const studentIds = [...new Set(paymentsMissingCustomer.map((payment) => payment.student_id).filter(Boolean) as string[])];
    const { data: students, error: studentsError } = await supabaseAdmin
      .from("students")
      .select("id, company_id, asaas_customer_id")
      .eq("company_id", companyId)
      .in("id", studentIds);
    if (studentsError) throw new HttpError(500, "Snapshot financeiro indisponível: falha ao resolver clientes locais.");
    const customerByStudentId = new Map((students || [])
      .filter((student: any) => student.company_id === companyId && student.asaas_customer_id)
      .map((student: any) => [student.id, student.asaas_customer_id]));
    for (const payment of paymentsMissingCustomer) {
      payment.asaas_customer_id = customerByStudentId.get(payment.student_id as string) || null;
    }
  }
  const providerIds = new Set(localPayments.map((payment) => payment.asaas_payment_id).filter(Boolean) as string[]);
  const customerIds = [...new Set(localPayments.map((payment) => payment.asaas_customer_id).filter(Boolean) as string[])];
  const providerPaymentsById = new Map<string, AsaasFinancialPayment>();
  const providerGroupsById = new Map<string, AsaasFinancialPayment[]>();
  const unavailableProviderPaymentIds = new Set<string>();
  const unavailableProviderGroupIds = new Set<string>();
  const localByProviderId = new Map(localPayments
    .filter((payment) => payment.asaas_payment_id)
    .map((payment) => [payment.asaas_payment_id as string, payment]));
  let localCountExact: number | null = null;
  try {
    const { count, error } = await supabaseAdmin
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("company_id", companyId)
      .eq("billing_type", "CREDIT_CARD");
    if (error) throw error;
    localCountExact = count ?? null;
  } catch {
    throw new HttpError(503, "Snapshot financeiro indisponível: não foi possível validar completude local.");
  }
  if (localCountExact == null) {
    throw new HttpError(503, "Snapshot financeiro indisponível: contagem local indisponível.");
  }
  if (localCountExact != null && localCountExact > localPayments.length) {
    throw new HttpError(409, "Snapshot financeiro indisponível: volume local excede limite seguro.");
  }
  for (const local of localPayments) {
    if (local.asaas_payment_id && !local.asaas_customer_id) unavailableProviderPaymentIds.add(local.asaas_payment_id);
  }

  for (const customerId of customerIds) {
    try {
      const providerPayments = await fetchAsaasPaymentsByCustomer(customerId, deadlineAt);
      for (const payment of providerPayments) {
        if (!providerIds.has(payment.id)) continue;
        validateProviderPaymentScope(payment, localByProviderId.get(payment.id));
        providerPaymentsById.set(payment.id, payment);
      }
    } catch (error) {
      console.error("financial projection customer fetch failed", {
        customerRef: customerId.slice(0, 8),
        ...safeProviderFailure(error),
      });
      for (const local of localPayments) {
        if (local.asaas_customer_id === customerId && local.asaas_payment_id) {
          unavailableProviderPaymentIds.add(local.asaas_payment_id);
        }
      }
    }
  }

  const missingProviderIds = [...providerIds].filter((id) =>
    !providerPaymentsById.has(id) && !unavailableProviderPaymentIds.has(id)
  );
  for (const providerId of missingProviderIds) {
    if (providerPaymentsById.has(providerId)) continue;
    try {
      const payment = normalizeAsaasFinancialPayment(await financialProjectionAsaasGet(`/payments/${encodeURIComponent(providerId)}`, deadlineAt));
      validateProviderPaymentScope(payment, localByProviderId.get(providerId));
      providerPaymentsById.set(providerId, payment);
      if (payment.installment && !providerGroupsById.has(payment.installment) && !unavailableProviderGroupIds.has(payment.installment)) {
        const groupPayments = await fetchAsaasInstallmentPayments(payment.installment, deadlineAt);
        validateProviderGroupScope(payment.installment, groupPayments, payment.customer || "");
        if (!groupPayments.some((groupPayment) => groupPayment.id === providerId)) {
          throw new HttpError(409, "Snapshot financeiro indisponível: grupo Asaas não contém pagamento consultado.");
        }
        providerGroupsById.set(payment.installment, groupPayments);
        for (const groupPayment of groupPayments) {
          if (!providerIds.has(groupPayment.id)) continue;
          validateProviderPaymentScope(groupPayment, localByProviderId.get(groupPayment.id));
          providerPaymentsById.set(groupPayment.id, groupPayment);
        }
      }
    } catch (error) {
      console.error("financial projection payment fetch failed", {
        paymentRef: providerId.slice(0, 8),
        ...safeProviderFailure(error),
      });
      unavailableProviderPaymentIds.add(providerId);
    }
  }

  const groupIds = [...new Set(
    [...providerPaymentsById.values()]
      .map((payment) => payment.installment)
      .filter(Boolean) as string[],
  )];

  for (const groupId of groupIds) {
    if (providerGroupsById.has(groupId)) continue;
    try {
      const groupPayments = await fetchAsaasInstallmentPayments(groupId, deadlineAt);
      const seedPayment = [...providerPaymentsById.values()].find((payment) => payment.installment === groupId);
      if (!seedPayment?.customer) throw new HttpError(409, "Snapshot financeiro indisponível: cliente do grupo ausente.");
      validateProviderGroupScope(groupId, groupPayments, seedPayment.customer);
      providerGroupsById.set(groupId, groupPayments);
      for (const payment of groupPayments) {
        if (!providerIds.has(payment.id)) continue;
        validateProviderPaymentScope(payment, localByProviderId.get(payment.id));
        providerPaymentsById.set(payment.id, payment);
      }
    } catch (error) {
      console.error("financial projection group fetch failed", {
        groupRef: groupId.slice(0, 8),
        ...safeProviderFailure(error),
      });
      unavailableProviderGroupIds.add(groupId);
    }
  }

  const projection = buildFinancialProjection({
    localPayments,
    providerPaymentsById,
    providerGroupsById,
    unavailableProviderPaymentIds,
    unavailableProviderGroupIds,
  });

  return {
    source: "asaas-readonly",
    companyId,
    generatedAt: new Date().toISOString(),
    localPaymentCount: localPayments.length,
    providerPaymentCount: providerPaymentsById.size,
    providerGroupCount: projection.groupIds.length,
    entries: projection.entries,
    unresolved: projection.unresolved,
  };
}

async function syncPayments(body: any) {
  const { companyId, syncAll } = body;

  // Get all students with asaas_customer_id for this company
  let studentsQuery = supabaseAdmin.from("students").select("id, asaas_customer_id, full_name, company_id, selected_plan_id");
  if (companyId) studentsQuery = studentsQuery.eq("company_id", companyId);
  const { data: students } = await studentsQuery.not("asaas_customer_id", "is", null);

  if (!students || students.length === 0) {
    return { synced: 0, message: "Nenhum aluno com cadastro no Asaas encontrado." };
  }

  let synced = 0;

  // Calculate 6 months ago date for syncAll
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const dateFilter = syncAll ? `&dateCreated[ge]=${businessDateYmd(sixMonthsAgo)}` : "";

  for (const student of students) {
    try {
      // Fetch payments from Asaas with pagination
      let allAsaasPayments: any[] = [];
      let offset = 0;
      const limit = 100;
      let hasMore = true;

      while (hasMore) {
        const data = await asaasFetch(`/payments?customer=${student.asaas_customer_id}&limit=${limit}&offset=${offset}${dateFilter}`);
        const page = data.data || [];
        allAsaasPayments = allAsaasPayments.concat(page);
        hasMore = data.hasMore === true && page.length === limit;
        offset += limit;
        // Safety: stop if not syncAll and we already got first page
        if (!syncAll) break;
      }

      const asaasPayments = allAsaasPayments;

      // Group by installment ID to calculate installment count
      const installmentGroups: Record<string, number> = {};
      for (const ap of asaasPayments) {
        if (ap.installment) {
          installmentGroups[ap.installment] = (installmentGroups[ap.installment] || 0) + 1;
        }
      }

      for (const ap of asaasPayments) {
        const providerStatus = asaasPaymentStatus(ap);

        // Determine correct installment_count:
        // If payment belongs to an installment group, count how many in the group
        // Otherwise it's a single payment (à vista)
        const installmentCount = ap.installment
          ? (installmentGroups[ap.installment] || 1)
          : 1;

        // Check if already exists locally
          const { data: existing } = await supabaseAdmin
            .from("payments")
            .select("id, status, student_id, company_id, plan_id")
          .eq("asaas_payment_id", ap.id)
          .maybeSingle();

        if (existing) {
          // Update status + correct installment_count
          const { error: updateError } = await supabaseAdmin
            .from("payments")
            .update({
              status: providerStatus,
              invoice_url: ap.invoiceUrl || null,
              installment_count: installmentCount,
            })
            .eq("id", existing.id);
          if (updateError) throw updateError;
          if (providerStatus && existing.company_id &&
            ((existing.status !== providerStatus && existing.plan_id) ||
              providerStatus === "REFUNDED" || providerStatus === "OVERDUE")) {
            await applyPaymentStatusEffects(student.id, providerStatus, ap.id, existing.plan_id, existing.company_id);
          }
        } else {
          // Insert new
          const { error: insertError } = await supabaseAdmin.from("payments").insert({
            student_id: student.id,
            company_id: student.company_id || null,
            asaas_customer_id: student.asaas_customer_id,
            asaas_payment_id: ap.id,
            billing_type: ap.billingType || null,
            value: Number(ap.value) || 0,
            status: providerStatus || "PENDING",
            due_date: ap.dueDate || null,
            invoice_url: ap.invoiceUrl || null,
            installment_count: installmentCount,
          });
          if (insertError) throw insertError;
          // Cobranças externas sem snapshot imutável do plano são apenas importadas.
          // Ativação/renovação automática fica bloqueada até reconciliação manual do plano pago.
        }
        synced++;
      }
    } catch (err) {
      console.error(`Error syncing payments for student ${student.id}:`, err);
    }
  }

  return { synced, message: `${synced} cobranças sincronizadas do Asaas.` };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { action, ...body } = await req.json();
    const adminActions = new Set([
      "check-connection",
      "create-customer",
      "update-customer",
      "create-invoice",
      "sync-payments",
      "financial-installment-snapshot",
    ]);
    const checkoutActions = new Set(["create-payment", "create-foreign-card-payment", "get-pix-qrcode", "create-card-payment", "get-payment-status"]);
    if (adminActions.has(action)) {
      const tenant = await requireAdminTenant(req, body);
      body.companyId = body.companyId || tenant.companyId;
      await requireCompanyFeature(supabaseAdmin, tenant.companyId, "hasFinancial");
    } else if (checkoutActions.has(action)) {
      if (body.checkoutToken) {
        const link = await requireCheckoutToken(body, action);
        body.renewalOfEnrollmentId = link.renewal_of_enrollment_id;
      } else {
        const tenant = await requireAdminTenant(req, body);
        body.companyId = body.companyId || tenant.companyId;
        body.renewalOfEnrollmentId = null;
      }
      const forwardedFor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
      const connectingIp = req.headers.get("cf-connecting-ip")?.trim();
      body.remoteIp = connectingIp || forwardedFor || body.remoteIp;
    }

    let result;
    switch (action) {
      case "check-connection":
        result = await checkConnection();
        break;
      case "create-customer":
        result = await createCustomer(body);
        break;
      case "create-payment":
        result = await createPayment(body);
        break;
      case "create-foreign-card-payment":
        // Do not allow request fields to alter the provider method or add card data.
        result = await createPayment({ ...body, billingType: body.billingType ?? "CREDIT_CARD" }, true);
        break;
      case "get-pix-qrcode":
        result = await getPixQrCode(body);
        break;
      case "create-card-payment":
        result = await createCardPayment(body);
        break;
      case "get-payment-status":
        result = await getPaymentStatus(body);
        break;
      case "create-invoice":
        result = await createInvoice(body);
        break;
      case "update-customer":
        result = await updateCustomer(body);
        break;
      case "sync-payments":
        result = await syncPayments(body);
        break;
      case "financial-installment-snapshot":
        result = await getFinancialProjection(body);
        break;
      default:
        throw new Error(`Ação desconhecida: ${action}`);
    }

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Edge function error", { status: error instanceof HttpError || error instanceof ForeignBillingError ? error.status : 400 });
    const message = error instanceof Error ? error.message : "Erro interno";
    return new Response(
      JSON.stringify({ error: message, ...(error instanceof ForeignBillingError ? { code: error.code } : {}) }),
      {
        status: error instanceof HttpError || error instanceof FeatureHttpError || error instanceof ForeignBillingError ? error.status : 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
