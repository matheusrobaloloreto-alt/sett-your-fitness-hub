import { acknowledgeDashboardFeedback, loadDashboardFeedbackOrigin, readVerifiedFeedbackMessage } from "./dashboard-feedback.ts";
import { completeStudentLoginClaim, claimStudentLoginGeneration, issueStudentLoginToken, loadStudentLoginSnapshot, LoginPreflightError, verifyStudentLoginToken } from "../_shared/student-login-credentials.ts";
import { dispatchMessageSequence } from "../_shared/message-sequence.ts";
import { attributeManualWhatsAppEcho } from "../_shared/whatsappManualAttribution.ts";
import { validateRenderedMessageParts, type MessagePart } from "../_shared/company-product-settings.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireCompanyFeature } from "../_shared/company-feature-entitlements.ts";
import { HttpError } from "../_shared/tenant-auth.ts";
import { formatSignedWhatsAppMessage, normalizeWhatsAppSignatureName } from "../_shared/whatsappSignature.ts";
import {
  directWhatsAppJidVariants,
  evolutionTextRecipient,
  resolveVerifiedWhatsAppRecipient,
  storageObjectPathFromUrl,
} from "../_shared/whatsappIdentity.ts";
import {
  providerErrorDetails,
  sanitizeProviderErrorForLog,
} from "../_shared/provider-error-redaction.ts";
import {
  type OutboundWhatsAppMediaSource,
  resolveOutboundWhatsAppMediaType,
  validateOutboundWhatsAppMedia,
} from "../_shared/whatsappMedia.ts";
import {
  providerIssueFromResponse,
  type WhatsAppProviderIssue,
} from "../_shared/whatsappProviderState.ts";
import {
  evolutionBaseCandidates,
  probeProviderEndpoint,
  probeZapiFallback,
  safeProviderHost,
} from "../_shared/whatsappProviderDiagnostics.ts";
import {
  connectionProviderFailure,
  type ConnectionProviderError,
  probeWhatsAppConnection,
  readWhatsAppConnectionState,
  readWhatsAppCreationEvidence,
} from "../_shared/whatsappConnectionProbe.ts";
import { isWhatsAppInstanceLiveConnected } from "../_shared/whatsappLiveInstance.ts";
import {
  isTransientWhatsAppEditCommitError,
  messageEditEligibility,
  normalizeEditedMessageText,
  type WhatsAppMessageEditErrorCode,
} from "../_shared/whatsappMessageEdit.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function providerIssueError(issue: WhatsAppProviderIssue) {
  if (
    issue === "whatsapp_instance_not_connected" ||
    issue === "whatsapp_instance_missing"
  ) {
    return {
      error:
        "A conexão do WhatsApp caiu. Abra Configurações > WhatsApp e reconecte o número.",
      code: issue,
    };
  }
  if (issue === "whatsapp_recipient_rejected") {
    return {
      error:
        "O WhatsApp recusou o destinatário. Confirme o número vinculado à conversa e tente novamente.",
      code: issue,
    };
  }
  if (issue === "whatsapp_provider_unauthorized") {
    return {
      error:
        "A integração do WhatsApp perdeu a autorização. Reconecte a instância nas configurações.",
      code: issue,
    };
  }
  if (issue === "whatsapp_provider_busy") {
    return {
      error:
        "O provedor do WhatsApp está ocupado. Aguarde alguns instantes e tente novamente.",
      code: issue,
    };
  }
  if (issue === "whatsapp_provider_invalid_payload") {
    return {
      error:
        "A integração do WhatsApp recusou o formato da mensagem. A equipe técnica precisa revisar o conector.",
      code: issue,
    };
  }
  return {
    error:
      "O provedor do WhatsApp não conseguiu enviar a mensagem. Verifique a conexão da instância.",
    code: issue,
  };
}

function providerSendError(status: number, rawBody = "") {
  return providerIssueError(providerIssueFromResponse(status, rawBody));
}

function providerIssueHttpStatus(issue: WhatsAppProviderIssue) {
  if (
    issue === "whatsapp_instance_not_connected" ||
    issue === "whatsapp_instance_missing"
  ) return 409;
  if (issue === "whatsapp_provider_busy") return 503;
  return 502;
}

function verifiedRecipientError(code: string) {
  const messages: Record<string, string> = {
    whatsapp_student_mismatch:
      "A conversa selecionada não pertence ao aluno informado.",
    whatsapp_student_not_found:
      "O aluno vinculado à conversa não foi encontrado nesta empresa.",
    whatsapp_student_phone_missing:
      "O aluno vinculado não possui um telefone válido para WhatsApp.",
    whatsapp_student_phone_ambiguous:
      "O cadastro do aluno possui telefones divergentes. Revise o contato antes de enviar.",
    whatsapp_stored_recipient_mismatch:
      "O destinatário salvo nesta conversa diverge do telefone do aluno. Envio bloqueado para revisão.",
    whatsapp_recipient_mismatch:
      "A conversa mudou de destinatário antes do envio. Reabra o contato e tente novamente.",
  };
  return {
    error: messages[code] ||
      "Não foi possível confirmar com segurança o destinatário.",
    code,
  };
}

function outboundMediaError(code: string) {
  const messages: Record<string, string> = {
    whatsapp_media_invalid_reference:
      "O arquivo enviado não pertence a uma origem permitida.",
    whatsapp_media_scope_mismatch:
      "O arquivo não pertence a esta empresa, conversa ou aluno.",
    whatsapp_media_missing:
      "O arquivo não foi encontrado ou ainda não terminou de carregar.",
    whatsapp_media_too_large: "O arquivo ultrapassa o limite de 512 MB.",
    whatsapp_media_mime_mismatch:
      "O tipo real do arquivo diverge do tipo informado.",
    whatsapp_media_delivery_type_mismatch:
      "A forma de envio não corresponde ao tipo real e ao tamanho do arquivo.",
    whatsapp_media_unsupported_type:
      "Este tipo de arquivo não é permitido para envio.",
  };
  return {
    error: messages[code] ||
      "Não foi possível validar o arquivo antes do envio.",
    code,
  };
}

function messageEditError(code: WhatsAppMessageEditErrorCode) {
  const messages: Record<WhatsAppMessageEditErrorCode, string> = {
    whatsapp_edit_not_outgoing: "Só é possível editar mensagens enviadas por você.",
    whatsapp_edit_not_text: "O WhatsApp permite editar apenas mensagens de texto.",
    whatsapp_edit_external_id_missing: "Esta mensagem ainda não foi confirmada pelo WhatsApp.",
    whatsapp_edit_timestamp_invalid: "Não foi possível confirmar quando a mensagem foi enviada.",
    whatsapp_edit_window_expired: "O prazo de 15 minutos para editar esta mensagem expirou.",
    whatsapp_edit_content_invalid: "Digite uma mensagem de até 4.096 caracteres.",
    whatsapp_edit_content_unchanged: "A mensagem não foi alterada.",
  };
  return { error: messages[code], code };
}

function extractExternalMessageId(payload: any): string | null {
  const candidate = payload?.key?.id ||
    payload?.message?.key?.id ||
    payload?.data?.key?.id ||
    payload?.id ||
    null;
  return candidate ? String(candidate) : null;
}

function normalizeArrayPayload(payload: any, keys: string[]): any[] {
  if (Array.isArray(payload)) return payload;
  for (const key of keys) {
    if (Array.isArray(payload?.[key])) return payload[key];
  }
  return [];
}

function truncatePreview(value: unknown): string | null {
  const text = String(value || "").trim();
  if (!text) return null;
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

function buildQuotedMessage(
  preview: string | null,
  type?: string | null,
): Record<string, unknown> {
  if (type === "image") return { imageMessage: { caption: preview || "" } };
  if (type === "video") return { videoMessage: { caption: preview || "" } };
  if (type === "audio") return { audioMessage: {} };
  if (type === "document") {
    return { documentMessage: { fileName: preview || "arquivo" } };
  }
  if (type === "sticker") return { stickerMessage: {} };
  return { conversation: preview || "Mensagem" };
}

function extensionFromMime(mimetype: string | null) {
  if (!mimetype) return "bin";
  if (mimetype.includes("jpeg")) return "jpg";
  if (mimetype.includes("png")) return "png";
  if (mimetype.includes("webp")) return "webp";
  if (mimetype.includes("mp4")) return "mp4";
  if (mimetype.includes("ogg")) return "ogg";
  if (mimetype.includes("opus")) return "ogg";
  if (mimetype.includes("mpeg")) return "mp3";
  if (mimetype.includes("pdf")) return "pdf";
  return mimetype.split("/")[1]?.split(";")[0]?.replace(/[^a-z0-9]/gi, "") ||
    "bin";
}

function decodeBase64(base64: string) {
  const clean = base64.includes(",") ? base64.split(",").pop() || "" : base64;
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function persistRemoteFile(args: {
  adminClient: any;
  bucket: string;
  url: string;
  filePath: string;
  fallbackMime: string;
  signedSeconds?: number;
}) {
  const response = await fetch(args.url);
  if (!response.ok) return null;

  const contentType = response.headers.get("content-type") || args.fallbackMime;
  const bytes = new Uint8Array(await response.arrayBuffer());
  const pathWithExtension = args.filePath.includes(".")
    ? args.filePath
    : `${args.filePath}.${extensionFromMime(contentType)}`;

  const { error: uploadError } = await args.adminClient.storage
    .from(args.bucket)
    .upload(pathWithExtension, bytes, { contentType, upsert: true });
  if (uploadError) {
    console.error(
      "remote file persistence upload failed:",
      uploadError.message,
    );
    return null;
  }

  const { data: signed } = await args.adminClient.storage
    .from(args.bucket)
    .createSignedUrl(
      pathWithExtension,
      args.signedSeconds || 60 * 60 * 24 * 30,
    );
  return signed?.signedUrl || null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Unauthorized" }, 401);
    }

    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await anonClient.auth
      .getClaims(token);
    if (claimsError || !claimsData?.claims || claimsData.claims.is_anonymous === true) {
      return json({ error: "Unauthorized" }, 401);
    }

    const userId = claimsData.claims.sub as string;

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { data: hasAdmin } = await adminClient.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    const { data: hasMaster } = await adminClient.rpc("has_role", {
      _user_id: userId,
      _role: "master",
    });
    const { data: hasCoord } = await adminClient.rpc("has_role", {
      _user_id: userId,
      _role: "coordinator",
    });
    const { data: hasTrainer } = await adminClient.rpc("has_role", {
      _user_id: userId,
      _role: "trainer",
    });

    const isPrivileged = !!(hasAdmin || hasMaster);
    const canChat = isPrivileged || !!hasCoord || !!hasTrainer;
    if (!canChat) return json({ error: "Forbidden" }, 403);

    const body = await req.json();
    const { action, companyId: bodyCompanyId } = body;
    if (body.loginAccess != null && action !== "send-message") {
      throw new LoginPreflightError("student_login_preflight_required",400);
    }

    // Restrict instance/admin actions to admin/master only
    const adminOnlyActions = new Set([
      "init-connection",
      "restart-connection",
      "disconnect",
      "check-status",
      "provider-diagnostics",
      "refresh-qr",
      "disable-external-bot",
      "fetch-bot-settings",
      "configure-history-sync",
    ]);
    if (adminOnlyActions.has(action) && !isPrivileged) {
      return json({ error: "Forbidden" }, 403);
    }

    const evoUrl = Deno.env.get("EVOLUTION_API_URL") || "";
    const evoKey = Deno.env.get("EVOLUTION_API_KEY") || "";
    const webhookSecret = Deno.env.get("WHATSAPP_WEBHOOK_SECRET") || "";
    const zapiInstanceId = Deno.env.get("ZAPI_INSTANCE_ID") || "";
    const zapiToken = Deno.env.get("ZAPI_TOKEN") || "";
    const zapiClientToken = Deno.env.get("ZAPI_CLIENT_TOKEN") || "";

    const evoHeaders: Record<string, string> = {
      "Content-Type": "application/json",
      apikey: evoKey,
    };

    // Resolve the user's own company once (used for defaulting + tenant validation).
    const { data: userCompanyId } = await adminClient.rpc(
      "get_user_company_id",
      { _user_id: userId },
    );

    // Resolve target company; default to the user's own company when not provided.
    const resolvedCompanyId = bodyCompanyId || userCompanyId || null;
    if (!resolvedCompanyId) return json({ error: "Company not found" }, 400);

    // SECURITY (IDOR): only master may operate on a company other than their own; every other
    // role is locked to their own company. This function uses the service-role client, which
    // bypasses RLS, so without this check a trusted bodyCompanyId would allow cross-tenant access.
    if (!hasMaster && resolvedCompanyId !== userCompanyId) {
      return json({ error: "Forbidden: company mismatch" }, 403);
    }
    // Access/contact preflight has no messaging effect and remains available for
    // explicit copy/generation even without a WhatsApp provider/entitlement.
    if(action !== "preflight-student-login") {
      await requireCompanyFeature(adminClient, resolvedCompanyId, "hasWhatsApp");
    }
    if((action === "preflight-student-login" || body.loginAccess != null) && !hasMaster) {
      const member=await adminClient.rpc("is_company_staff",{_user_id:userId,_company_id:resolvedCompanyId});
      if(member.error)throw new LoginPreflightError("student_login_preflight_unavailable",503);
      if(member.data!==true)return json({error:"Forbidden"},403);
    }

    const usesDashboardFeedback = action === "workout-feedback-origin" || action === "acknowledge-workout-feedback"
      || (action === "send-message" && body.dashboardFeedbackId != null);
    if (usesDashboardFeedback && !isPrivileged) {
      const permittedRoles = [hasCoord && "coordinator", hasTrainer && "trainer"].filter(Boolean);
      const { data: permission, error } = await adminClient.from("role_permissions").select("role")
        .eq("company_id", resolvedCompanyId).eq("module", "whatsapp").eq("enabled", true)
        .in("role", permittedRoles).limit(1).maybeSingle();
      if (error || !permission) return json({ error: "Acesso ao WhatsApp indisponível." }, 403);
    }
    const dashboardFeedback = usesDashboardFeedback
      ? await loadDashboardFeedbackOrigin(anonClient, adminClient, resolvedCompanyId, body.dashboardFeedbackId)
      : null;
    if (action === "workout-feedback-origin" && dashboardFeedback) {
      const { origin, message } = dashboardFeedback;
      return json({ chatId: origin.chat_id, studentId: origin.student_id, message });
    }
    if (action === "acknowledge-workout-feedback" && dashboardFeedback) {
      const { origin } = dashboardFeedback;
      if (origin.reviewed_at) return json({ reviewed: true });
      const { data: instance, error } = await adminClient.from("whatsapp_instances")
        .select("instance_name").eq("company_id", resolvedCompanyId).eq("id", origin.instance_id)
        .eq("status", "connected").maybeSingle();
      if (error || !instance?.instance_name || !evoUrl || !evoKey) {
        throw new HttpError(409, "A instância original do WhatsApp está indisponível.");
      }
      // The cached status can lag behind a provider reconnect; confirm live.
      if (!await isWhatsAppInstanceLiveConnected({ baseUrl: evoUrl, apiKey: evoKey, instanceName: instance.instance_name })) {
        throw new HttpError(409, "A instância original do WhatsApp está indisponível.");
      }
      return json(await acknowledgeDashboardFeedback({
        db: adminClient, binding: dashboardFeedback, userId, feedbackId: body.dashboardFeedbackId,
        providerUrl: `${evoUrl}/message/sendReaction/${encodeURIComponent(instance.instance_name)}`, headers: evoHeaders,
      }));
    }

    // SECURITY (IDOR): when a chatId is supplied, ensure it belongs to this company
    // before any read/update/delete touches it (service-role bypasses RLS).
    let boundChat: {
      id: string;
      remote_jid: string;
      student_id: string | null;
      contact_name: string | null;
      instance_id: string | null;
    } | null = null;
    if (body.chatId) {
      const { data: chatRow } = await adminClient
        .from("whatsapp_chats")
        .select("id, remote_jid, student_id, contact_name, instance_id")
        .eq("id", body.chatId)
        .eq("company_id", resolvedCompanyId)
        .maybeSingle();
      if (!chatRow) {
        return json({ error: "Forbidden: chat not in company" }, 403);
      }
      boundChat = chatRow;
    }

    const verifyOutboundRecipient = async (
      clientRemoteJid: unknown,
      requestedStudentId?: unknown,
    ) => {
      const expectedStudentId = String(
        requestedStudentId || boundChat?.student_id || "",
      ).trim();
      let student:
        | { id: string; phone: string | null; whatsapp: string | null; country_code: string | null }
        | null = null;
      if (expectedStudentId) {
        const { data, error } = await adminClient
          .from("students")
          .select("id, phone, whatsapp, country_code")
          .eq("id", expectedStudentId)
          .eq("company_id", resolvedCompanyId)
          .maybeSingle();
        if (error) {
          throw new Error(
            `Failed to verify WhatsApp student identity: ${error.message}`,
          );
        }
        student = data;
      }
      return resolveVerifiedWhatsAppRecipient({
        clientRemoteJid,
        chatRemoteJid: boundChat?.remote_jid,
        chatStudentId: boundChat?.student_id,
        requestedStudentId,
        student,
      });
    };

    // This action is read-only and deliberately precedes all provider configuration,
    // connection probes, message writes and credential generation.
    if (action === "preflight-student-login") {
      const snapshot = await loadStudentLoginSnapshot(adminClient, {
        companyId: resolvedCompanyId, studentId: body.studentId,
        chatId: body.chatId ?? null, remoteJid: body.remoteJid ?? null,
      });
      const issued = await issueStudentLoginToken(snapshot, userId,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "");
      return json({ready:true,companyId:snapshot.companyId,studentId:snapshot.studentId,
        chatId:snapshot.chatId,remoteJid:snapshot.remoteJid,stateFingerprint:snapshot.stateHash,
        preflightToken:issued.token,expiresAt:issued.expiresAt});
    }

    // Read/unread is application state and must not depend on the external
    // WhatsApp provider being online. The service-role update is safe only
    // after the authenticated tenant and chat ownership checks above.
    if (action === "set-read-state") {
      if (!body.chatId || typeof body.unread !== "boolean") {
        return json({ error: "chatId and unread are required" }, 400);
      }
      const unreadCount = body.unread ? 1 : 0;
      const { data: updatedChat, error: updateError } = await adminClient
        .from("whatsapp_chats")
        .update({ unread_count: unreadCount })
        .eq("id", body.chatId)
        .eq("company_id", resolvedCompanyId)
        .select("id, unread_count")
        .single();
      if (updateError) {
        console.error(
          "Failed to update WhatsApp read state:",
          updateError.message,
        );
        return json({ error: "Failed to update read state" }, 500);
      }
      return json(updatedChat);
    }

    if (
      action !== "provider-diagnostics" &&
      (!evoUrl || !evoKey || !webhookSecret)
    ) {
      if (action === "check-status") {
        return json({ status: "not_configured", configured: false });
      }
      return json({
        error: "Integração WhatsApp ainda não configurada no servidor.",
        code: "whatsapp_not_configured",
      }, 503);
    }

    const outboundActions = new Set([
      "send-message",
      "send-message-sequence",
      "send-media",
      "edit-message",
    ]);
    let signatureName: string | null = null;
    if ((action === "send-message" || action === "send-media" || action === "send-message-sequence") && body.signMessages === true) {
      const { data: profile, error: profileError } = await adminClient.from("profiles")
        .select("full_name").eq("user_id", userId).maybeSingle();
      signatureName = normalizeWhatsAppSignatureName(profile?.full_name || "") || null;
      if (profileError || !signatureName) {
        return json({
          error: "Preencha seu nome no perfil antes de assinar mensagens.",
          code: "whatsapp_signature_name_missing",
        }, 400);
      }
    }
    if (
      outboundActions.has(action) && boundChat && !boundChat.instance_id
    ) {
      return json({
        error:
          "A conversa não possui uma instância WhatsApp vinculada. Reimporte ou reconecte o contato antes de enviar.",
        code: "whatsapp_instance_not_connected",
      }, 409);
    }

    // Outbound text/media/edit must use the exact connected instance persisted on
    // the chat. A new conversation is allowed only when the tenant has exactly
    // one connected instance; maybeSingle fails closed on ambiguous rows.
    let instanceQuery = adminClient
      .from("whatsapp_instances")
      .select("id, instance_name, status, phone_number")
      .eq("company_id", resolvedCompanyId);
    if (outboundActions.has(action)) {
      if (boundChat?.instance_id) {
        // Cached connection events can lag behind the provider. Resolve only the
        // exact tenant-owned instance here; each send verifies it live below.
        instanceQuery = instanceQuery.eq("id", boundChat.instance_id);
      } else {
        instanceQuery = instanceQuery.eq("status", "connected");
      }
    } else {
      instanceQuery = instanceQuery.limit(1);
    }
    const { data: instanceRow, error: instanceLookupError } =
      await instanceQuery
        .maybeSingle();
    if (
      outboundActions.has(action) && (instanceLookupError || !instanceRow)
    ) {
      return json({
        error:
          "A instância WhatsApp vinculada à conversa não está conectada ou é ambígua.",
        code: "whatsapp_instance_not_connected",
      }, 409);
    }
    if (instanceLookupError) {
      throw new Error(
        `Failed to load WhatsApp instance: ${instanceLookupError.message}`,
      );
    }

    const instanceName = instanceRow?.instance_name ||
      `company-${resolvedCompanyId}`;
    let persistedInstanceId = instanceRow?.id || null;

    const persistInstance = async (patch: Record<string, unknown>) => {
      const payload = {
        instance_name: instanceName,
        company_id: resolvedCompanyId,
        ...patch,
        updated_at: new Date().toISOString(),
      };

      const query = persistedInstanceId
        ? adminClient
          .from("whatsapp_instances")
          .update(payload)
          .eq("id", persistedInstanceId)
          .select("id")
          .maybeSingle()
        : adminClient
          .from("whatsapp_instances")
          .insert(payload)
          .select("id")
          .single();

      const { data, error } = await query;
      if (error) {
        throw new Error(
          `Failed to persist WhatsApp instance: ${error.message}`,
        );
      }
      if (data?.id) persistedInstanceId = data.id;
    };

    const probeConnection = () => probeWhatsAppConnection({
      baseUrl: evoUrl,
      instanceName,
      headers: evoHeaders,
    });
    const connectionErrorResponse = (failure: ConnectionProviderError) => json({
      status: "unknown",
      code: failure.issue,
      error: "Não foi possível verificar a conexão do WhatsApp no provedor. Tente novamente mais tarde.",
    }, providerIssueHttpStatus(failure.issue));

    const verifyLiveOutboundInstance = async () => {
      const probe = await probeConnection();
      if (probe.kind === "provider_error") {
        return { ok: false as const, issue: probe.issue };
      }
      if (probe.kind === "missing") {
        await persistInstance({ status: "disconnected", phone_number: null, qr_code: null });
        return { ok: false as const, issue: "whatsapp_instance_missing" as const };
      }
      const state = probe.status;
      if (state !== "connected") {
        await persistInstance({
          status: state,
          phone_number: null,
          ...(state === "disconnected" ? { qr_code: null } : {}),
        });
        return {
          ok: false as const,
          issue: "whatsapp_instance_not_connected" as WhatsAppProviderIssue,
        };
      }
      if (instanceRow && instanceRow.status !== "connected") {
        // Best-effort self-heal of a stale cached status. The provider already
        // confirmed the session, so a failed write must not block the send, and
        // later sequence parts in this request must not rewrite it.
        try {
          await persistInstance({ status: "connected", qr_code: null });
          instanceRow.status = "connected";
        } catch (error) {
          console.warn(
            "[whatsapp-manager] live status self-heal failed:",
            error instanceof Error ? error.message : String(error),
          );
        }
      }
      return { ok: true as const };
    };

    // Admin-only, read-only diagnostics. It intentionally returns no URLs,
    // provider bodies, phone numbers, instance identifiers or secret values.
    if (action === "provider-diagnostics") {
      const candidates = evolutionBaseCandidates(evoUrl);
      const evolution = await Promise.all(
        candidates.map(async (candidate, index) => ({
          candidate: index === 0 ? "configured" : "origin",
          fetchInstances: await probeProviderEndpoint(
            fetch,
            `${candidate}/instance/fetchInstances`,
            evoHeaders,
          ),
          connectionState: await probeProviderEndpoint(
            fetch,
            `${candidate}/instance/connectionState/${
              encodeURIComponent(instanceName)
            }`,
            evoHeaders,
          ),
        })),
      );

      const zapi = await probeZapiFallback({
        instanceId: zapiInstanceId,
        token: zapiToken,
        clientToken: zapiClientToken,
        expectedPhone: instanceRow?.phone_number || null,
      });

      return json({
        evolution: {
          configured: Boolean(evoUrl && evoKey),
          host: safeProviderHost(evoUrl),
          configuredBaseHasPath: (() => {
            try {
              return new URL(evoUrl).pathname.replace(/\/+$/, "") !== "";
            } catch {
              return false;
            }
          })(),
          candidates: evolution,
        },
        zapi,
      });
    }

    // ─── Helper: create fresh instance ───
    const createFreshInstance = async () => {
      console.log("[createFreshInstance] Creating instance");
      const webhookUrl = new URL(
        `${Deno.env.get("SUPABASE_URL")}/functions/v1/whatsapp-webhook`,
      );
      webhookUrl.searchParams.set("token", webhookSecret);
      const createRes = await fetch(`${evoUrl}/instance/create`, {
        method: "POST",
        headers: evoHeaders,
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          instanceName,
          integration: "WHATSAPP-BAILEYS",
          qrcode: true,
          syncFullHistory: true,
          webhook: {
            url: webhookUrl.toString(),
            headers: { "x-webhook-secret": webhookSecret },
            byEvents: false,
            base64: false,
            events: ["MESSAGES_UPSERT", "MESSAGES_SET", "MESSAGES_UPDATE", "CONNECTION_UPDATE"],
          },
        }),
      }).catch(() => null);

      if (!createRes?.ok) {
        return connectionErrorResponse(connectionProviderFailure(createRes?.status ?? null));
      }

      const createData = await createRes.json().catch(() => null);
      const evidence = readWhatsAppCreationEvidence(createData, instanceName);
      if (!evidence) {
        return connectionErrorResponse(connectionProviderFailure(createRes.status));
      }
      console.log(
        "[createFreshInstance] provider response:",
        {
          state: evidence.status,
          hasQr: Boolean(evidence.qrCode),
        },
      );
      await persistInstance({
        status: evidence.status,
        qr_code: evidence.qrCode,
      });

      return json({
        status: evidence.status,
        qrcode: evidence.qrCode,
      });
    };

    // Existing provider instances predate newer webhook events. Reconcile the
    // subscription idempotently whenever an administrator checks a connected
    // instance so delivery/read receipts keep working after upgrades.
    const ensureDeliveryWebhook = async () => {
      const webhookUrl = new URL(
        `${Deno.env.get("SUPABASE_URL")}/functions/v1/whatsapp-webhook`,
      );
      webhookUrl.searchParams.set("token", webhookSecret);
      const webhookPayloads = [
        {
          webhook: {
            enabled: true,
            url: webhookUrl.toString(),
            headers: { "x-webhook-secret": webhookSecret },
            byEvents: false,
            base64: false,
            events: ["MESSAGES_UPSERT", "MESSAGES_SET", "MESSAGES_UPDATE", "CONNECTION_UPDATE"],
          },
        },
        {
          enabled: true,
          url: webhookUrl.toString(),
          webhook_by_events: false,
          webhook_base64: false,
          events: [
            "MESSAGES_UPSERT",
            "MESSAGES_SET",
            "MESSAGES_UPDATE",
            "messages.upsert",
            "messages.set",
            "messages.update",
            "CONNECTION_UPDATE",
            "connection.update",
          ],
          headers: { "x-webhook-secret": webhookSecret },
        },
      ];
      let errorDetails = "provider_status_0:whatsapp_provider_failure";
      for (const payload of webhookPayloads) {
        try {
          const response = await fetch(
            `${evoUrl}/webhook/set/${instanceName}`,
            {
              method: "POST",
              headers: evoHeaders,
              body: JSON.stringify(payload),
            },
          );
          if (response.ok) return { ok: true as const };
          const rawBody = await response.text().catch(() => "");
          const issue = providerIssueFromResponse(response.status, rawBody);
          console.error(
            "delivery webhook provider error:",
            sanitizeProviderErrorForLog(response.status, issue, rawBody),
          );
          errorDetails = providerErrorDetails(response.status, issue, rawBody);
        } catch {
          console.error("delivery webhook provider error: network_failure");
          errorDetails = "provider_status_0:whatsapp_provider_failure";
        }
      }
      return { ok: false as const, details: errorDetails };
    };

    // ─── Helper: destroy instance (logout + delete) ───
    const destroyInstance = async () => {
      try {
        await fetch(`${evoUrl}/instance/logout/${instanceName}`, {
          method: "DELETE",
          headers: evoHeaders,
        });
      } catch { /* ignore */ }
      try {
        await fetch(`${evoUrl}/instance/delete/${instanceName}`, {
          method: "DELETE",
          headers: evoHeaders,
        });
      } catch { /* ignore */ }
    };

    // Connecting or refreshing an existing session never destroys it. Only an
    // explicit init with independently confirmed absence may create an instance.
    const connectExistingInstance = async () => {
      let connectData: any;
      try {
        const response = await fetch(
          `${evoUrl}/instance/connect/${encodeURIComponent(instanceName)}`,
          { method: "GET", headers: evoHeaders, signal: AbortSignal.timeout(8_000) },
        );
        if (!response.ok) return connectionErrorResponse(connectionProviderFailure(response.status));
        connectData = await response.json();
      } catch {
        return connectionErrorResponse(connectionProviderFailure(null));
      }
      if (!connectData || typeof connectData !== "object" || Array.isArray(connectData) || connectData.error) {
        return connectionErrorResponse(connectionProviderFailure(200));
      }
      const state = readWhatsAppConnectionState(connectData);
      if ((Object.hasOwn(connectData, "state") || (connectData.instance && Object.hasOwn(connectData.instance, "state"))) && !state) {
        return connectionErrorResponse(connectionProviderFailure(200));
      }
      const candidate = connectData.base64 ?? connectData.qrcode?.base64;
      if (candidate != null && typeof candidate !== "string") {
        return connectionErrorResponse(connectionProviderFailure(200));
      }
      const qr = typeof candidate === "string" && candidate.trim() ? candidate : null;
      if (!state && !qr && !(Number.isInteger(connectData.count) && connectData.count >= 0)) {
        return connectionErrorResponse(connectionProviderFailure(200));
      }
      if (state === "connected") {
        await persistInstance({ status: "connected", qr_code: null });
        return json({ status: "connected", qrcode: null });
      }
      if (qr) await persistInstance({ status: "waiting_qr", qr_code: qr });
      return json({ status: "waiting_qr", qrcode: qr });
    };

    // ─── INIT CONNECTION ───
    if (action === "init-connection") {
      const probe = await probeConnection();
      if (probe.kind === "provider_error") return connectionErrorResponse(probe);
      if (probe.kind === "missing") return await createFreshInstance();
      if (probe.status === "connected") {
        await persistInstance({ status: "connected", qr_code: null });
        return json({ status: "connected" });
      }
      return await connectExistingInstance();
    }

    // ─── RESTART CONNECTION ───
    if (action === "restart-connection") {
      console.log("Restarting instance:", instanceName);
      await destroyInstance();

      await persistInstance({
        status: "disconnected",
        qr_code: null,
        phone_number: null,
      });

      // Small delay to let Evolution clean up
      await new Promise((r) => setTimeout(r, 1000));

      return await createFreshInstance();
    }

    // ─── REFRESH QR (re-fetch a new QR for an existing waiting instance) ───
    if (action === "refresh-qr") {
      const probe = await probeConnection();
      if (probe.kind === "provider_error") return connectionErrorResponse(probe);
      if (probe.kind === "missing") {
        return json({ status: "disconnected", code: "whatsapp_instance_missing" }, 409);
      }
      if (probe.status === "connected") {
        await persistInstance({ status: "connected", qr_code: null });
        return json({ status: "connected", qrcode: null });
      }
      return await connectExistingInstance();
    }

    // ─── CHECK STATUS ───
    if (action === "check-status") {
      const probe = await probeConnection();
      if (probe.kind === "provider_error") return connectionErrorResponse(probe);
      if (probe.kind === "missing") {
        await persistInstance({
          status: "disconnected",
          phone_number: null,
          qr_code: null,
        });
        return json({ status: "disconnected", code: "whatsapp_instance_missing" });
      }
      const mappedStatus = probe.status;

      let connectedPhone: string | null = null;
      if (mappedStatus === "connected") {
        try {
          const detailsRes = await fetch(
            `${evoUrl}/instance/fetchInstances?instanceName=${
              encodeURIComponent(instanceName)
            }`,
            { headers: evoHeaders, signal: AbortSignal.timeout(8_000) },
          );
          if (detailsRes.ok) {
            const detailsData = await detailsRes.json();
            const details = Array.isArray(detailsData)
              ? detailsData[0]
              : detailsData;
            const owner = details?.ownerJid || details?.instance?.owner ||
              details?.owner || null;
            connectedPhone = owner ? String(owner).replace(/\D/g, "") : null;
          }
        } catch {
          console.warn("[check-status] Failed to load connected phone");
        }
      }

      await persistInstance({
        status: mappedStatus,
        ...(mappedStatus === "connected"
          ? (connectedPhone ? { phone_number: connectedPhone } : {})
          : { phone_number: null }),
        ...(mappedStatus === "connected" || mappedStatus === "disconnected" ? { qr_code: null } : {}),
      });

      let deliveryWebhookConfigured: boolean | null = null;
      if (mappedStatus === "connected") {
        const webhookResult = await ensureDeliveryWebhook();
        deliveryWebhookConfigured = webhookResult.ok;
      }

      return json({
        status: mappedStatus,
        phone: connectedPhone,
        deliveryWebhookConfigured,
      });
    }

    // ─── DISCONNECT ───
    if (action === "disconnect") {
      await fetch(`${evoUrl}/instance/logout/${instanceName}`, {
        method: "DELETE",
        headers: evoHeaders,
      });

      await persistInstance({
        status: "disconnected",
        qr_code: null,
        phone_number: null,
      });

      return json({ status: "disconnected" });
    }

    // ─── CONFIGURE HISTORY SYNC ───
    // Keeps future reconnects capable of restoring WhatsApp history without
    // resetting the currently connected instance.
    if (action === "configure-history-sync") {
      const settingsResponse = await fetch(
        `${evoUrl}/settings/find/${instanceName}`,
        {
          headers: evoHeaders,
        },
      );
      const settingsPayload = settingsResponse.ok
        ? await settingsResponse.json().catch(() => ({}))
        : {};
      const currentSettings = settingsPayload?.settings || settingsPayload ||
        {};
      const settingsUpdate = await fetch(
        `${evoUrl}/settings/set/${instanceName}`,
        {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({
            rejectCall: currentSettings.rejectCall === true,
            msgCall: currentSettings.msgCall || "",
            groupsIgnore: currentSettings.groupsIgnore === true,
            alwaysOnline: currentSettings.alwaysOnline === true,
            readMessages: currentSettings.readMessages === true,
            readStatus: currentSettings.readStatus === true,
            syncFullHistory: true,
          }),
        },
      );
      if (!settingsUpdate.ok) {
        const rawBody = await settingsUpdate.text().catch(() => "");
        const issue = providerIssueFromResponse(
          settingsUpdate.status,
          rawBody,
        );
        console.error(
          "configure-history-sync provider error:",
          sanitizeProviderErrorForLog(settingsUpdate.status, issue, rawBody),
        );
        return json({
          error: "Failed to enable WhatsApp history",
          details: providerErrorDetails(settingsUpdate.status, issue, rawBody),
        }, 502);
      }

      const webhookResult = await ensureDeliveryWebhook();
      if (!webhookResult.ok) {
        return json({
          error: "Failed to configure WhatsApp history webhook",
          details: webhookResult.details,
        }, 502);
      }
      return json({ success: true, syncFullHistory: true });
    }

    // ─── SEND MESSAGE ───
    if (action === "send-message") {
      const {
        remoteJid,
        content: rawContent,
        chatId,
        quotedMessageDbId,
        quotedMessageId,
        quotedFromMe,
        quotedMessageContent,
        quotedMessageType,
        studentId,
        contactName,
      } = body;
      if (!remoteJid || !String(rawContent || "").trim()) {
        return json({ error: "remoteJid and content required" }, 400);
      }
      const content = signatureName
        ? formatSignedWhatsAppMessage(String(rawContent), signatureName)
        : rawContent;

      const liveInstance = await verifyLiveOutboundInstance();
      if (!liveInstance.ok) {
        const failure = providerIssueError(liveInstance.issue);
        return json(failure, providerIssueHttpStatus(liveInstance.issue));
      }

      const verifiedRecipient = await verifyOutboundRecipient(
        remoteJid,
        studentId,
      );
      if (!verifiedRecipient.ok) {
        return json(verifiedRecipientError(verifiedRecipient.code), 409);
      }
      const effectiveRemoteJid = verifiedRecipient.remoteJid;

      if (dashboardFeedback && (
        dashboardFeedback.origin.chat_id !== chatId || dashboardFeedback.origin.student_id !== studentId
        || dashboardFeedback.origin.instance_id !== instanceRow?.id
        || dashboardFeedback.origin.remote_jid !== effectiveRemoteJid
        || dashboardFeedback.origin.message_id !== quotedMessageDbId
      )) throw new HttpError(409, "A conversa ou a citação original do feedback mudou.");

      const sendBody: Record<string, unknown> = {
        number: evolutionTextRecipient(effectiveRemoteJid),
        text: content,
      };

      let quotedDbId: string | null = null;
      let quotedExternalId = quotedMessageId ? String(quotedMessageId) : null;
      let quotedPreview = truncatePreview(quotedMessageContent);
      let quotedSource = typeof quotedFromMe === "boolean"
        ? (quotedFromMe ? "outgoing" : "incoming")
        : null;
      let quotedType = typeof quotedMessageType === "string"
        ? quotedMessageType
        : null;

      if (dashboardFeedback) {
        // Recheck the exact provider message after preflight, including sender and direction.
        const message = await readVerifiedFeedbackMessage(adminClient, dashboardFeedback.origin);
        quotedDbId = message.id;
        quotedExternalId = message.message_id_external;
        quotedPreview = truncatePreview(message.content) || (message.media_type ? "Mídia" : "Mensagem");
        quotedSource = "incoming";
        quotedType = message.type;
      } else if (quotedMessageDbId && chatId) {
        const { data: quotedRow, error: quotedError } = await adminClient
          .from("whatsapp_messages")
          .select(
            "id, chat_id, content, source, type, media_type, message_id_external",
          )
          .eq("id", quotedMessageDbId)
          .eq("chat_id", chatId)
          .eq("company_id", resolvedCompanyId)
          .maybeSingle();

        if (quotedError) {
          console.error(
            "Failed to load quoted WhatsApp message:",
            quotedError.message,
          );
        }

        if (quotedRow?.message_id_external) {
          quotedDbId = quotedRow.id;
          quotedExternalId = quotedRow.message_id_external;
          quotedPreview = truncatePreview(quotedRow.content) ||
            (quotedRow.media_type ? "Mídia" : "Mensagem");
          quotedSource = quotedRow.source || quotedSource;
          quotedType = quotedRow.type || quotedType;
        }
      }

      if (quotedExternalId) {
        const quoteFromMe = dashboardFeedback ? false : quotedSource === "outgoing" || quotedFromMe === true;
        const quotedMessage = buildQuotedMessage(quotedPreview, quotedType);
        const quoteKey = {
          remoteJid: effectiveRemoteJid,
          fromMe: quoteFromMe,
          id: quotedExternalId,
        };

        // Evolution v2 accepts `quoted`, but some builds require the quoted message
        // payload as well as the key for WhatsApp to render the native reply card.
        sendBody.quoted = {
          key: quoteKey,
          message: quotedMessage,
        };
        sendBody.contextInfo = {
          stanzaId: quotedExternalId,
          participant: quoteFromMe ? undefined : effectiveRemoteJid,
          quotedMessage,
        };
      }

      let loginSendClaim: {snapshot:Awaited<ReturnType<typeof loadStudentLoginSnapshot>>;state:Awaited<ReturnType<typeof verifyStudentLoginToken>>}|null=null;
      if (body.loginAccess != null) {
        if (!body.loginAccess || typeof body.loginAccess !== "object" ||
            !studentId || body.loginAccess.studentId !== studentId) {
          throw new LoginPreflightError("student_login_preflight_required",400);
        }
        const current = await loadStudentLoginSnapshot(adminClient, {
          companyId: resolvedCompanyId, studentId, chatId:chatId??null, remoteJid: effectiveRemoteJid,
        });
        const sendState = await verifyStudentLoginToken(body.loginAccess.preflightToken, current, userId,
          Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", "send");
        if (current.chat && current.chat.instance_id !== instanceRow?.id) {
          throw new LoginPreflightError("student_login_preflight_stale");
        }
        await claimStudentLoginGeneration(adminClient,current,sendState);
        loginSendClaim={snapshot:current,state:sendState};
      }

      const sendRes = await fetch(
        `${evoUrl}/message/sendText/${instanceName}`,
        {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify(sendBody),
        },
      );

      if (!sendRes.ok) {
        const rawBody = await sendRes.text().catch(() => "");
        const failure = providerSendError(sendRes.status, rawBody);
        const details = providerErrorDetails(sendRes.status, failure.code);
        console.error(
          "WhatsApp sendText failed",
          JSON.stringify({
            ...sanitizeProviderErrorForLog(sendRes.status, failure.code),
            companyId: resolvedCompanyId,
            chatId: boundChat?.id || null,
          }),
        );
        return json(
          { ...failure, providerStatus: sendRes.status, details },
          providerIssueHttpStatus(failure.code as WhatsAppProviderIssue),
        );
      }

      const sendData = await sendRes.json();
      const externalMessageId = extractExternalMessageId(sendData);
      if(loginSendClaim) {
        if(!externalMessageId) throw new LoginPreflightError("student_login_send_uncertain",503);
        await completeStudentLoginClaim(adminClient,loginSendClaim.snapshot,loginSendClaim.state);
      }
      let persistenceWarning = false;

      let persistedChatId = chatId || null;
      if (!persistedChatId) {
        const digits = effectiveRemoteJid.replace(/\D/g, "");
        const databaseRemoteJid = effectiveRemoteJid.includes("@")
          ? effectiveRemoteJid
          : `${digits}@s.whatsapp.net`;
        let existingChat: { id: string } | null = null;
        if (instanceRow?.id) {
          const { data } = await adminClient
            .from("whatsapp_chats")
            .select("id")
            .eq("company_id", resolvedCompanyId)
            .eq("instance_id", instanceRow.id)
            .in("remote_jid", directWhatsAppJidVariants(databaseRemoteJid))
            .order("created_at", { ascending: true })
            .limit(1)
            .maybeSingle();
          existingChat = data;
        }
        const chatPayload = {
          company_id: resolvedCompanyId,
          instance_id: instanceRow?.id || null,
          remote_jid: databaseRemoteJid,
          contact_name: contactName || null,
          student_id: studentId || null,
          last_message: content,
          last_message_at: new Date().toISOString(),
          unread_count: 0,
        };
        const chatQuery = existingChat
          ? adminClient.from("whatsapp_chats").update(chatPayload).eq(
            "id",
            existingChat.id,
          ).select("id").single()
          : adminClient.from("whatsapp_chats").insert(chatPayload).select("id")
            .single();
        const { data: createdChat, error: chatError } = await chatQuery;
        if (chatError) {
          console.error(
            "Failed to persist new WhatsApp chat:",
            chatError.message,
          );
          persistenceWarning = true;
        } else {
          persistedChatId = createdChat.id;
        }
      }

      let insertedMessage: Record<string, unknown> | null = null;
      if (persistedChatId) {
        const { data: insertedRow, error: messageInsertError } =
          await adminClient.from("whatsapp_messages").insert({
            chat_id: persistedChatId,
            company_id: resolvedCompanyId,
            content,
            source: "outgoing",
            type: "text",
            is_from_me: true,
            sender_id: userId,
            message_id_external: externalMessageId,
            quoted_message_id: quotedDbId,
            quoted_message_external_id: quotedExternalId,
            quoted_message_preview: quotedPreview,
            quoted_message_source: quotedSource,
            origin: "panel_manual",
            timestamp: new Date().toISOString(),
          }).select("*").maybeSingle();
        if (messageInsertError) {
          if (messageInsertError.code === "23505" && externalMessageId) {
            const { data: attributed, error: attributionError } = await attributeManualWhatsAppEcho(
              adminClient, resolvedCompanyId, persistedChatId, externalMessageId, userId,
            );
            const racedRow = attributed ?? (await adminClient.from("whatsapp_messages").select("*")
              .eq("company_id", resolvedCompanyId).eq("chat_id", persistedChatId)
              .eq("message_id_external", externalMessageId).eq("is_from_me", true).maybeSingle()).data;
            if (racedRow) insertedMessage = racedRow;
            if (attributionError || !racedRow) persistenceWarning = true;
          } else {
            persistenceWarning = true;
            console.error(
              "Failed to persist sent WhatsApp message:",
              messageInsertError.message,
            );
          }
        }
        if (insertedRow) insertedMessage = insertedRow;

        // Update last_message_at and last_sender_id
        const { error: chatUpdateError } = await adminClient.from(
          "whatsapp_chats",
        ).update({
          last_message: content,
          last_message_at: new Date().toISOString(),
          unread_count: 0,
          last_sender_id: userId,
        }).eq("id", persistedChatId);
        if (chatUpdateError) {
          persistenceWarning = true;
          console.error(
            "Failed to update WhatsApp chat preview:",
            chatUpdateError.message,
          );
        }
      }

      return json({
        success: true,
        messageId: externalMessageId,
        chatId: persistedChatId,
        message: insertedMessage,
        persistenceWarning,
      });
    }

    // Explicit human action: authenticated tenant/chat checks above apply to the whole occurrence.
    if (action === "send-message-sequence") {
      if (typeof body.remoteJid !== 'string' || !/^[1-9]\d{7,14}@s\.whatsapp\.net$/.test(body.remoteJid) || typeof body.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(body.requestId)) {
        return json({ error: 'Valid remoteJid and stable requestId required', code: 'sequence_request_invalid' }, 400);
      }
      let parts: MessagePart[];
      try {
        // Manual drafts are already rendered. The shared validator still enforces shape, count and private refs.
        parts = validateRenderedMessageParts(body.parts);
      } catch { return json({ error: 'Invalid message sequence', code: 'sequence_parts_invalid' }, 400); }
      if (signatureName) parts = parts.map(part => ({ ...part, text: formatSignedWhatsAppMessage(part.text, signatureName!) }));
      const assertManualAccess = async () => {
        const master = await adminClient.rpc('has_role', { _user_id: userId, _role: 'master' });
        if (master.error) throw new Error('sequence_access_revoked');
        if (master.data !== true) {
          const member = await adminClient.rpc('is_company_staff', { _user_id: userId, _company_id: resolvedCompanyId });
          if (member.error || member.data !== true) throw new Error('sequence_access_revoked');
        }
      };
      // A new contact must acquire its durable, tenant/instance-scoped chat before snapshotting.
      // Unique(instance_id,remote_jid) arbitrates simultaneous creation; never relink an existing chat.
      if (!boundChat) {
        try {
          await assertManualAccess();
          const live = await verifyLiveOutboundInstance();
          if (!live.ok) throw new Error('sequence_instance_unavailable');
          const recipient = await verifyOutboundRecipient(body.remoteJid, body.studentId);
          if (!recipient.ok) return json(verifiedRecipientError(recipient.code), 409);
          const columns = 'id,remote_jid,student_id,contact_name,instance_id';
          const findChat = () => adminClient.from('whatsapp_chats').select(columns)
            .eq('company_id', resolvedCompanyId).eq('instance_id', instanceRow!.id)
            .in('remote_jid', directWhatsAppJidVariants(recipient.remoteJid)).maybeSingle();
          let resolved = await findChat();
          if (resolved.error) throw new Error('sequence_chat_unavailable');
          if (!resolved.data) {
            resolved = await adminClient.from('whatsapp_chats').insert({
              company_id: resolvedCompanyId, instance_id: instanceRow!.id,
              remote_jid: recipient.remoteJid, student_id: recipient.studentId,
              contact_name: typeof body.contactName === 'string' ? body.contactName.slice(0, 200) : null,
              unread_count: 0,
            }).select(columns).single();
            if (resolved.error?.code === '23505') resolved = await findChat();
          }
          if (resolved.error || !resolved.data?.id) throw new Error('sequence_chat_unavailable');
          boundChat = resolved.data;
        } catch {
          return json({ success: false, sequenceComplete: false, code: 'sequence_not_completed',
            error: 'Conversa não disponível; preserve o requestId para retomar.', chatId: boundChat?.id || null,
          }, 422);
        }
      }
      if (!boundChat) return json({ success: false, sequenceComplete: false, code: 'sequence_not_completed' }, 422);
      const expectedStudent = boundChat.student_id || null;
      // Pin the validated provider route after resolving a new or equivalent BR conversation.
      // Subsequent checks remain exact against that route, so a real recipient change still fails.
      const verifiedSequenceRecipient = await verifyOutboundRecipient(body.remoteJid, body.studentId);
      if (!verifiedSequenceRecipient.ok) return json({ success: false, sequenceComplete: false, code: 'sequence_not_completed', chatId: boundChat.id, error: 'Destinatário da conversa não confirmado; revise o contato antes de retomar.' }, 422);
      const sequenceRemoteJid = verifiedSequenceRecipient.remoteJid;
      const beforeSend = async () => {
        await assertManualAccess();
        const chat = await adminClient.from('whatsapp_chats').select('remote_jid,student_id,instance_id').eq('id', boundChat!.id).eq('company_id', resolvedCompanyId).maybeSingle();
        if (chat.error || !chat.data || chat.data.remote_jid !== sequenceRemoteJid || (chat.data.student_id || null) !== expectedStudent || chat.data.instance_id !== instanceRow?.id) throw new Error('sequence_recipient_changed');
        const live = await verifyLiveOutboundInstance();
        if (!live.ok) throw new Error('sequence_instance_unavailable');
        const recipient = await verifyOutboundRecipient(sequenceRemoteJid, body.studentId);
        if (!recipient.ok || recipient.remoteJid !== sequenceRemoteJid) throw new Error('sequence_recipient_changed');
      };
      try {
        await beforeSend();
        await dispatchMessageSequence({
          admin: adminClient, companyId: resolvedCompanyId, chatId: boundChat.id,
          occurrence: `manual:${boundChat.id}:${body.requestId}`, parts, recipient: sequenceRemoteJid,
          instanceName, evoUrl, evoKey, beforeSend, metadata: { actorId: userId, signMessages: body.signMessages === true },
        });
        return json({ success: true, sequenceComplete: true, requestId: body.requestId, chatId: boundChat.id });
      } catch (error) {
        const ambiguous = error instanceof Error && error.message === 'dispatch_uncertain';
        return json({ success: false, sequenceComplete: false, chatId: boundChat.id, code: ambiguous ? 'dispatch_uncertain' : 'sequence_not_completed',
          error: ambiguous ? 'Resultado de envio incerto. Revise antes de reenviar.' : 'Sequência não concluída; preserve o requestId para retomar.',
        }, ambiguous ? 409 : 422);
      }
    }

    // ─── SEND MEDIA ───
    if (action === "send-media") {
      const {
        remoteJid,
        mediaUrl: clientMediaUrl,
        caption: rawCaption,
        chatId,
        studentId,
        fileName,
        mediatype: clientMediaType,
        mimeType: claimedMimeType,
      } = body;
      if (!remoteJid) return json({ error: "remoteJid required" }, 400);
      const caption = signatureName
        ? formatSignedWhatsAppMessage(String(rawCaption || ""), signatureName)
        : rawCaption;

      const liveInstance = await verifyLiveOutboundInstance();
      if (!liveInstance.ok) {
        const failure = providerIssueError(liveInstance.issue);
        return json(failure, providerIssueHttpStatus(liveInstance.issue));
      }
      const verifiedRecipient = await verifyOutboundRecipient(
        remoteJid,
        studentId,
      );
      if (!verifiedRecipient.ok) {
        return json(verifiedRecipientError(verifiedRecipient.code), 409);
      }
      const effectiveMediaRecipient = evolutionTextRecipient(
        verifiedRecipient.remoteJid,
      );

      // Never forward an arbitrary client URL to the WhatsApp provider. Resolve the
      // object inside our own Storage project, validate its tenant scope and real
      // metadata, then create a fresh short-lived URL on the server.
      const requestedSource = String(body.mediaSource || "")
        .trim() as OutboundWhatsAppMediaSource;
      let mediaStorageBucket = String(body.mediaStorageBucket || "").trim();
      let mediaStoragePath = String(body.mediaStoragePath || "").trim();
      let mediaSource: OutboundWhatsAppMediaSource | "" = requestedSource;
      const mediaStudentId =
        String(studentId || boundChat?.student_id || "").trim() || null;

      // Transitional compatibility for a cached frontend: infer only approved
      // Storage references from the signed URL, then re-sign the local object.
      if (!mediaStorageBucket || !mediaStoragePath || !mediaSource) {
        for (
          const bucket of ["whatsapp-media", "student-files", "evaluations"]
        ) {
          const inferredPath = storageObjectPathFromUrl(clientMediaUrl, bucket);
          if (!inferredPath) continue;
          mediaStorageBucket = bucket;
          mediaStoragePath = inferredPath;
          mediaSource = boundChat?.id &&
              inferredPath.startsWith(`${resolvedCompanyId}/${boundChat.id}/`)
            ? "chat-upload"
            : "student-upload";
          break;
        }
      }

      if (!mediaStorageBucket || !mediaStoragePath || !mediaSource) {
        return json(
          outboundMediaError("whatsapp_media_invalid_reference"),
          400,
        );
      }

      let templateAttachmentPaths: string[] = [];
      const templateId = typeof body.templateId === "string" ? body.templateId : null;
      if (mediaSource === "template-upload") {
        if (!templateId || !boundChat?.id) {
          return json(outboundMediaError("whatsapp_media_invalid_reference"), 400);
        }
        const { data: template, error: templateError } = await adminClient
          .from("message_templates")
          .select("attachments")
          .eq("id", templateId)
          .eq("company_id", resolvedCompanyId)
          .maybeSingle();
        if (templateError || !template) {
          return json(outboundMediaError("whatsapp_media_scope_mismatch"), 403);
        }
        templateAttachmentPaths = Array.isArray(template.attachments)
          ? template.attachments.map((item: { path?: unknown } | null) => item?.path)
            .filter((path: unknown): path is string => typeof path === "string")
          : [];
        if (!templateAttachmentPaths.includes(mediaStoragePath)) {
          return json(outboundMediaError("whatsapp_media_scope_mismatch"), 403);
        }
      }

      const separatorIndex = mediaStoragePath.lastIndexOf("/");
      const directory = separatorIndex >= 0
        ? mediaStoragePath.slice(0, separatorIndex)
        : "";
      const objectName = separatorIndex >= 0
        ? mediaStoragePath.slice(separatorIndex + 1)
        : mediaStoragePath;
      const { data: storedObjects, error: storedObjectError } =
        await adminClient.storage
          .from(mediaStorageBucket)
          .list(directory, { limit: 100, search: objectName });
      if (storedObjectError) {
        console.error(
          "Failed to inspect outbound WhatsApp media",
          JSON.stringify({
            companyId: resolvedCompanyId,
            chatId: boundChat?.id || null,
            bucket: mediaStorageBucket,
            code: storedObjectError.name || "storage_list_failed",
          }),
        );
        return json(outboundMediaError("whatsapp_media_missing"), 400);
      }
      const storedObject = (storedObjects || []).find((item) =>
        item.name === objectName
      ) || null;
      const validation = validateOutboundWhatsAppMedia({
        source: mediaSource,
        bucket: mediaStorageBucket,
        path: mediaStoragePath,
        companyId: resolvedCompanyId,
        chatId: boundChat?.id || null,
        studentId: mediaStudentId,
        templateId,
        templateAttachmentPaths,
        claimedMimeType,
        objectMimeType: storedObject?.metadata?.mimetype || null,
        objectSize: Number(storedObject?.metadata?.size || 0),
      });
      if (!validation.ok) return json(outboundMediaError(validation.code), 400);

      const { data: signedMedia, error: signedMediaError } = await adminClient
        .storage
        .from(mediaStorageBucket)
        .createSignedUrl(mediaStoragePath, 60 * 60 * 24 * 7);
      if (signedMediaError || !signedMedia?.signedUrl) {
        return json(outboundMediaError("whatsapp_media_missing"), 400);
      }
      const mediaUrl = signedMedia.signedUrl;
      const mimeType = validation.mimeType;

      // The provider delivery path is derived from server-validated object
      // metadata. The browser may only confirm the expected path; it cannot
      // relabel a PDF as an image or force a large video through inline media.
      const deliveryType = resolveOutboundWhatsAppMediaType({
        mimeType,
        size: validation.size,
        requestedMediaType: clientMediaType,
      });
      if (!deliveryType.ok) {
        return json(outboundMediaError(deliveryType.code), 400);
      }
      const evoMediaType = deliveryType.mediaType;

      let sendRes: Response;

      if (evoMediaType === "audio") {
        // Use dedicated WhatsApp audio endpoint for PTT voice messages
        sendRes = await fetch(
          `${evoUrl}/message/sendWhatsAppAudio/${instanceName}`,
          {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify({
              number: effectiveMediaRecipient,
              audio: mediaUrl,
              encoding: true,
            }),
          },
        );

        // Fallback to sendMedia if dedicated endpoint doesn't exist
        if (!sendRes.ok) {
          console.log("sendWhatsAppAudio failed, falling back to sendMedia");
          sendRes = await fetch(`${evoUrl}/message/sendMedia/${instanceName}`, {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify({
              number: effectiveMediaRecipient,
              media: mediaUrl,
              mediatype: "audio",
              caption: "",
            }),
          });
        }
      } else if (evoMediaType === "sticker") {
        sendRes = await fetch(`${evoUrl}/message/sendSticker/${instanceName}`, {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({
            number: effectiveMediaRecipient,
            sticker: mediaUrl,
          }),
        });
      } else {
        sendRes = await fetch(`${evoUrl}/message/sendMedia/${instanceName}`, {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({
            number: effectiveMediaRecipient,
            media: mediaUrl,
            mediatype: evoMediaType,
            caption: caption || "",
            ...(evoMediaType === "document"
              ? { fileName: fileName || "arquivo.pdf" }
              : {}),
          }),
        });
      }

      if (!sendRes.ok) {
        const rawBody = await sendRes.text().catch(() => "");
        const failure = providerSendError(sendRes.status, rawBody);
        const details = providerErrorDetails(sendRes.status, failure.code);
        console.error(
          "WhatsApp sendMedia failed",
          JSON.stringify({
            ...sanitizeProviderErrorForLog(sendRes.status, failure.code),
            companyId: resolvedCompanyId,
            chatId: boundChat?.id || null,
          }),
        );
        return json(
          { ...failure, providerStatus: sendRes.status, details },
          providerIssueHttpStatus(failure.code as WhatsAppProviderIssue),
        );
      }

      const sendData = await sendRes.json();
      const externalMessageId = extractExternalMessageId(sendData);
      let persistenceWarning = false;

      // Determine DB type and media_type
      const dbType = evoMediaType === "image"
        ? "image"
        : evoMediaType === "sticker"
        ? "sticker"
        : evoMediaType === "video"
        ? "video"
        : evoMediaType === "audio"
        ? "audio"
        : "document";
      const dbMediaType = mimeType || (evoMediaType === "image"
        ? "image/jpeg"
        : evoMediaType === "video"
        ? "video/mp4"
        : evoMediaType === "audio"
        ? "audio/ogg"
        : "application/pdf");
      const defaultContent = evoMediaType === "image"
        ? "📷 Imagem"
        : evoMediaType === "sticker"
        ? "Figurinha"
        : evoMediaType === "video"
        ? "🎬 Vídeo"
        : evoMediaType === "audio"
        ? "🎤 Áudio"
        : `📎 ${fileName || "arquivo.pdf"}`;
      let insertedMediaMessage: Record<string, unknown> | null = null;
      // Only the separate text is evidence of a delivered audio/sticker signature.
      const storedMediaContent = evoMediaType === "audio" || evoMediaType === "sticker"
        ? defaultContent
        : caption || defaultContent;
      if (chatId) {
        const { data: insertedMediaRow, error: messageInsertError } =
          await adminClient.from("whatsapp_messages").insert({
            chat_id: chatId,
            company_id: resolvedCompanyId,
            content: storedMediaContent,
            source: "outgoing",
            type: dbType,
            is_from_me: true,
            sender_id: userId,
            message_id_external: externalMessageId,
            media_url: mediaUrl,
            media_type: dbMediaType,
            media_storage_path: mediaStorageBucket === "whatsapp-media"
              ? mediaStoragePath
              : null,
            origin: "panel_manual",
            timestamp: new Date().toISOString(),
          }).select("*").maybeSingle();
        if (messageInsertError) {
          if (messageInsertError.code === "23505" && externalMessageId) {
            const { data: attributed, error: attributionError } = await attributeManualWhatsAppEcho(
              adminClient, resolvedCompanyId, chatId, externalMessageId, userId,
            );
            const racedRow = attributed ?? (await adminClient.from("whatsapp_messages").select("*")
              .eq("company_id", resolvedCompanyId).eq("chat_id", chatId)
              .eq("message_id_external", externalMessageId).eq("is_from_me", true).maybeSingle()).data;
            if (racedRow) insertedMediaMessage = racedRow;
            if (attributionError || !racedRow) persistenceWarning = true;
          } else {
            persistenceWarning = true;
            console.error(
              "Failed to persist sent WhatsApp media:",
              messageInsertError.message,
            );
          }
        }
        if (insertedMediaRow) insertedMediaMessage = insertedMediaRow;

        const { error: chatUpdateError } = await adminClient.from(
          "whatsapp_chats",
        ).update({
          last_message: storedMediaContent,
          last_message_at: new Date().toISOString(),
          unread_count: 0,
          last_sender_id: userId,
        }).eq("id", chatId);
        if (chatUpdateError) {
          persistenceWarning = true;
          console.error(
            "Failed to update WhatsApp media preview:",
            chatUpdateError.message,
          );
        }
      }

      // Audio and stickers have no WhatsApp caption. Never turn a failed
      // accompanying signature into a retry of media already delivered.
      let signatureWarning = false;
      let signatureMessage: Record<string, unknown> | null = null;
      if (signatureName && (evoMediaType === "audio" || evoMediaType === "sticker")) {
        try {
          const signatureResponse = await fetch(`${evoUrl}/message/sendText/${instanceName}`, {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify({ number: effectiveMediaRecipient, text: caption }),
          });
          if (!signatureResponse.ok) {
            signatureWarning = true;
          } else if (chatId) {
            const signatureData = await signatureResponse.json();
            const signatureReceipt = extractExternalMessageId(signatureData);
            const { data: signatureRow, error: signatureInsertError } = await adminClient
              .from("whatsapp_messages").insert({
                company_id: resolvedCompanyId,
                chat_id: chatId,
                content: caption,
                source: "outgoing",
                type: "text",
                is_from_me: true,
                sender_id: userId,
                message_id_external: signatureReceipt,
                origin: "panel_manual",
                timestamp: new Date().toISOString(),
              }).select("*").maybeSingle();
            signatureMessage = signatureRow;
            if (signatureInsertError?.code === "23505" && signatureReceipt) {
              const { data: attributed } = await attributeManualWhatsAppEcho(
                adminClient, resolvedCompanyId, chatId, signatureReceipt, userId,
              );
              signatureMessage = attributed;
              if (!attributed) persistenceWarning = true;
            } else if (signatureInsertError) persistenceWarning = true;
          }
        } catch {
          signatureWarning = true;
        }
      }
      return json({
        success: true,
        messageId: externalMessageId,
        message: insertedMediaMessage,
        persistenceWarning,
        signatureWarning,
        signatureMessage,
      });
    }

    // ─── FETCH PROFILE PICTURE ───
    // Evolution's contacts endpoint does not consistently include profilePicUrl.
    // Resolve one visible conversation on demand to keep chat loading fast.
    if (action === "fetch-profile-picture") {
      if (!body.chatId) return json({ error: "chatId required" }, 400);

      const { data: chat, error: chatError } = await adminClient
        .from("whatsapp_chats")
        .select("id, remote_jid")
        .eq("id", body.chatId)
        .eq("company_id", resolvedCompanyId)
        .maybeSingle();
      if (chatError) {
        throw new Error(`Failed to load chat profile: ${chatError.message}`);
      }
      if (!chat?.remote_jid) return json({ photo: null });

      const phoneBase = String(chat.remote_jid).replace(/@.*$/, "");
      const photoPayloads = [
        { number: chat.remote_jid },
        { number: phoneBase },
        phoneBase.startsWith("55") ? { number: phoneBase.slice(2) } : null,
      ].filter(Boolean) as Array<Record<string, string>>;

      let photo = "";
      for (const payload of photoPayloads) {
        const profileRes = await fetch(
          `${evoUrl}/chat/fetchProfilePictureUrl/${instanceName}`,
          {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify(payload),
          },
        );
        if (!profileRes.ok) continue;

        const profileData = await profileRes.json().catch(() => ({}));
        photo = String(
          profileData?.profilePictureUrl ||
            profileData?.profilePicUrl ||
            profileData?.pictureUrl ||
            profileData?.picture ||
            "",
        ).trim();
        if (photo) break;
      }

      if (photo) {
        const durablePhoto = await persistRemoteFile({
          adminClient,
          bucket: "whatsapp-media",
          url: photo,
          filePath: `${resolvedCompanyId}/${chat.id}/avatar`,
          fallbackMime: "image/jpeg",
        }).catch((error) => {
          console.error(
            "profile picture durable persistence failed",
            String(error),
          );
          return null;
        });
        const storedPhoto = durablePhoto || photo;
        const { error: photoError } = await adminClient
          .from("whatsapp_chats")
          .update({ contact_photo: storedPhoto })
          .eq("id", chat.id)
          .eq("company_id", resolvedCompanyId);
        if (photoError) {
          console.error(
            "profile picture persistence failed",
            photoError.message,
          );
        }
        return json({ photo: storedPhoto });
      }

      return json({ photo: null });
    }

    // ─── FETCH MEDIA (base64) ───
    if (action === "fetch-media") {
      const {
        messageId,
        remoteJid: mediaJid,
        fromMe,
        chatId: mediaChatId,
        messageDbId,
        mimeType: requestedMimeType,
      } = body;
      if (!messageId) return json({ error: "messageId required" }, 400);

      if (mediaChatId && messageDbId) {
        const { data: storedMessage } = await adminClient
          .from("whatsapp_messages")
          .select("media_storage_path, media_url, media_type")
          .eq("id", messageDbId)
          .eq("chat_id", mediaChatId)
          .eq("company_id", resolvedCompanyId)
          .maybeSingle();
        const storagePath = storedMessage?.media_storage_path ||
          storageObjectPathFromUrl(storedMessage?.media_url, "whatsapp-media");
        if (storagePath) {
          const { data: signed, error: signError } = await adminClient.storage
            .from("whatsapp-media")
            .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
          if (!signError && signed?.signedUrl) {
            await adminClient.from("whatsapp_messages")
              .update({
                media_url: signed.signedUrl,
                media_storage_path: storagePath,
              })
              .eq("id", messageDbId)
              .eq("chat_id", mediaChatId)
              .eq("company_id", resolvedCompanyId);
            return json({
              base64: null,
              mimetype: storedMessage?.media_type || requestedMimeType || null,
              mediaUrl: signed.signedUrl,
              source: "storage",
            });
          }
        }
      }

      const key: Record<string, unknown> = { id: messageId };
      if (mediaJid) key.remoteJid = mediaJid;
      if (typeof fromMe === "boolean") key.fromMe = fromMe;

      const tryGetBase64 = async (
        payload: Record<string, unknown>,
        label: string,
      ) => {
        const res = await fetch(
          `${evoUrl}/chat/getBase64FromMediaMessage/${instanceName}`,
          {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify(payload),
          },
        );

        if (!res.ok) {
          const errText = await res.text();
          const issue = providerIssueFromResponse(res.status, errText);
          console.error(
            `fetch-media ${label} failed:`,
            sanitizeProviderErrorForLog(res.status, issue, errText),
          );
          return {
            ok: false as const,
            errorDetails: providerErrorDetails(res.status, issue, errText),
          };
        }

        const mediaData = await res.json();
        if (mediaData?.base64) {
          return { ok: true as const, mediaData };
        }

        return {
          ok: false as const,
          errorDetails: "provider_status_200:media_unavailable",
        };
      };

      const persistFetchedMedia = async (mediaData: any) => {
        const mimetype = mediaData?.mimetype || requestedMimeType ||
          "application/octet-stream";
        if (!mediaChatId || !messageDbId || !mediaData?.base64) {
          return {
            base64: mediaData?.base64 || null,
            mimetype,
            mediaUrl: null,
          };
        }
        try {
          const bytes = decodeBase64(String(mediaData.base64));
          const filePath =
            `${resolvedCompanyId}/${mediaChatId}/inbound-${messageId}.${
              extensionFromMime(mimetype)
            }`;
          const { error: uploadError } = await adminClient.storage
            .from("whatsapp-media")
            .upload(filePath, bytes, { contentType: mimetype, upsert: true });
          if (uploadError) throw uploadError;

          const { data: signed } = await adminClient.storage
            .from("whatsapp-media")
            .createSignedUrl(filePath, 60 * 60 * 24 * 7);
          const mediaUrl = signed?.signedUrl || null;
          if (mediaUrl) {
            const { error: updateError } = await adminClient
              .from("whatsapp_messages")
              .update({
                media_url: mediaUrl,
                media_type: mimetype,
                media_storage_path: filePath,
              })
              .eq("id", messageDbId)
              .eq("chat_id", mediaChatId)
              .eq("company_id", resolvedCompanyId);
            if (updateError) {
              console.error(
                "fetch-media persistence update failed:",
                updateError.message,
              );
            }
          }
          return { base64: mediaData.base64, mimetype, mediaUrl };
        } catch (error) {
          console.error("fetch-media persistence failed:", String(error));
          return { base64: mediaData.base64, mimetype, mediaUrl: null };
        }
      };

      // Try common payload formats used across different Evolution builds
      const payloadAttempts: Array<
        { label: string; payload: Record<string, unknown> }
      > = [
        {
          label: "primary",
          payload: { message: { key }, convertToMp4: false },
        },
        {
          label: "minimal-key",
          payload: { message: { key: { id: messageId } }, convertToMp4: false },
        },
        { label: "root-key", payload: { key, convertToMp4: false } },
        { label: "root-id", payload: { id: messageId, convertToMp4: false } },
      ];

      let attempt: { ok: true; mediaData: any } | {
        ok: false;
        errorDetails: string;
      } = {
        ok: false,
        errorDetails: "provider_status_0:media_unavailable",
      };

      for (const current of payloadAttempts) {
        attempt = await tryGetBase64(current.payload, current.label);
        if (attempt.ok) {
          return json(await persistFetchedMedia(attempt.mediaData));
        }
      }

      // Hydrate full message from history and retry with richer payloads
      const findPayloads = [
        { where: { key }, limit: 50 },
        { where: { key: { id: messageId } }, limit: 50 },
        { key, limit: 50 },
      ];

      let hydratedMessage: any = null;

      for (const payload of findPayloads) {
        const findRes = await fetch(
          `${evoUrl}/chat/findMessages/${instanceName}`,
          {
            method: "POST",
            headers: evoHeaders,
            body: JSON.stringify(payload),
          },
        );

        if (!findRes.ok) continue;

        const findData = await findRes.json();
        const candidates = Array.isArray(findData)
          ? findData
          : Array.isArray(findData?.messages)
          ? findData.messages
          : Array.isArray(findData?.data)
          ? findData.data
          : Array.isArray(findData?.result)
          ? findData.result
          : [];

        hydratedMessage = candidates.find((m: any) => {
          const normalized = m?.message?.key ? m.message : m;
          const hasMedia = Boolean(
            normalized?.message?.imageMessage ||
              normalized?.message?.videoMessage ||
              normalized?.message?.audioMessage ||
              normalized?.message?.documentMessage ||
              normalized?.message?.stickerMessage,
          );
          return normalized?.key?.id === messageId && hasMedia;
        });

        if (hydratedMessage) break;
      }

      if (hydratedMessage) {
        const normalized = hydratedMessage?.message?.key
          ? hydratedMessage.message
          : hydratedMessage;
        const hydratedAttempts: Array<
          { label: string; payload: Record<string, unknown> }
        > = [
          {
            label: "hydrated-message",
            payload: { message: normalized, convertToMp4: false },
          },
          {
            label: "hydrated-key",
            payload: { message: { key: normalized?.key }, convertToMp4: false },
          },
        ];

        for (const current of hydratedAttempts) {
          attempt = await tryGetBase64(current.payload, current.label);
          if (attempt.ok) {
            return json(await persistFetchedMedia(attempt.mediaData));
          }
        }
      }

      // Non-fatal fallback: avoid bubbling 502 loops to the frontend when provider cannot resolve old media
      return json({
        base64: null,
        mimetype: null,
        error: "Media unavailable",
        details: attempt.errorDetails,
      });
    }

    // ─── FETCH CONTACTS ───
    if (action === "fetch-contacts") {
      const contactsRes = await fetch(
        `${evoUrl}/chat/findContacts/${instanceName}`,
        {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({}),
        },
      );

      if (!contactsRes.ok) {
        // Compatibility fallback for older Evolution API releases.
        const altRes = await fetch(`${evoUrl}/chat/contacts/${instanceName}`, {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({}),
        });
        if (!altRes.ok) return json({ contacts: [] });
        const altData = await altRes.json();
        return json({
          contacts: normalizeArrayPayload(altData, [
            "contacts",
            "data",
            "result",
          ]),
        });
      }

      const contactsData = await contactsRes.json();
      return json({
        contacts: normalizeArrayPayload(contactsData, [
          "contacts",
          "data",
          "result",
        ]),
      });
    }

    // ─── FETCH GROUPS ───
    if (action === "fetch-groups") {
      const groupsRes = await fetch(
        `${evoUrl}/group/fetchAllGroups/${instanceName}?getParticipants=false`,
        {
          headers: evoHeaders,
        },
      );

      if (!groupsRes.ok) return json({ groups: [] });

      const groupsData = await groupsRes.json();

      const rawGroups = normalizeArrayPayload(groupsData, [
        "groups",
        "data",
        "result",
      ]);

      const groups = rawGroups
        .map((g: any) => {
          const jid = g?.id?._serialized || g?.id || g?.jid || g?.remoteJid ||
            "";
          const subject = g?.subject || g?.name || g?.groupSubject || "";
          return { jid: String(jid), subject: String(subject).trim() };
        })
        .filter((g: { jid: string; subject: string }) =>
          g.jid.includes("@g.us") && g.subject.length > 0
        );

      return json({ groups });
    }

    // ─── EDIT TEXT MESSAGE ───
    if (action === "edit-message") {
      const messageId = typeof body.messageId === "string"
        ? body.messageId.trim()
        : "";
      if (!boundChat || !messageId) {
        return json({
          error: "Conversa e mensagem são obrigatórias para editar.",
          code: "whatsapp_edit_invalid_request",
        }, 400);
      }

      const { data: storedMessage, error: messageLookupError } =
        await adminClient
          .from("whatsapp_messages")
          .select(
            "id, chat_id, company_id, content, source, type, is_from_me, message_id_external, timestamp, created_at",
          )
          .eq("chat_id", boundChat.id)
          .eq("company_id", resolvedCompanyId)
          .eq("message_id_external", messageId)
          .maybeSingle();

      if (messageLookupError) {
        console.error("edit-message lookup failed", {
          code: messageLookupError.code || "database_error",
        });
        return json({
          error: "Não foi possível validar a mensagem para edição.",
          code: "whatsapp_edit_lookup_failed",
        }, 500);
      }
      if (!storedMessage) {
        return json({
          error: "Mensagem não encontrada nesta conversa.",
          code: "whatsapp_edit_message_not_found",
        }, 404);
      }

      const eligibility = messageEditEligibility(storedMessage);
      if (!eligibility.ok) {
        return json(messageEditError(eligibility.code), 409);
      }
      const editedText = normalizeEditedMessageText(
        body.content,
        storedMessage.content,
      );
      if (!editedText.ok) {
        return json(messageEditError(editedText.code), 400);
      }

      const verifiedRecipient = await verifyOutboundRecipient(
        boundChat.remote_jid,
        boundChat.student_id,
      );
      if (!verifiedRecipient.ok) {
        return json(verifiedRecipientError(verifiedRecipient.code), 409);
      }
      const effectiveEditJid = verifiedRecipient.remoteJid;
      if (!effectiveEditJid) {
        return json({
          error: "A conversa não possui um destinatário WhatsApp válido.",
          code: "whatsapp_edit_recipient_missing",
        }, 409);
      }

      const liveInstance = await verifyLiveOutboundInstance();
      if (!liveInstance.ok) {
        const failure = providerIssueError(liveInstance.issue);
        return json(failure, providerIssueHttpStatus(liveInstance.issue));
      }

      const providerUrl = `${evoUrl}/chat/updateMessage/${instanceName}`;
      const updateRes = await fetch(providerUrl, {
        method: "POST",
        headers: evoHeaders,
        body: JSON.stringify({
          number: evolutionTextRecipient(effectiveEditJid),
          text: editedText.text,
          key: {
            id: messageId,
            remoteJid: effectiveEditJid,
            fromMe: true,
          },
        }),
      });

      if (!updateRes.ok) {
        const rawBody = await updateRes.text().catch(() => "");
        const issue = providerIssueFromResponse(updateRes.status, rawBody);
        console.error(
          "edit-message provider error",
          sanitizeProviderErrorForLog(updateRes.status, issue, rawBody),
        );
        return json({
          ...providerIssueError(issue),
          details: providerErrorDetails(updateRes.status, issue, rawBody),
        }, providerIssueHttpStatus(issue));
      }

      const commitLocalEdit = () => adminClient.rpc(
        "commit_whatsapp_message_edit",
        {
          _company_id: resolvedCompanyId,
          _chat_id: boundChat.id,
          _message_external_id: messageId,
          _content: editedText.text,
          _edited_by: userId,
        },
      );
      let commitResult = await commitLocalEdit();
      if (isTransientWhatsAppEditCommitError(commitResult.error)) {
        commitResult = await commitLocalEdit();
      }
      const { data: updatedMessage, error: commitError } = commitResult;
      if (commitError || !updatedMessage) {
        console.error("edit-message local commit failed", {
          code: commitError?.code || "empty_result",
        });
        return json({
          error:
            "A mensagem foi editada no WhatsApp, mas a atualização local não foi confirmada. Recarregue a conversa.",
          code: "whatsapp_edit_local_sync_pending",
        }, 500);
      }

      return json({ success: true, message: updatedMessage });
    }

    // ─── DELETE MESSAGE FOR EVERYONE ───
    if (action === "delete-message") {
      const {
        remoteJid,
        messageId: msgExtId,
        chatId: deleteChatId,
        studentId,
      } = body;
      if (!remoteJid || !msgExtId) {
        return json({ error: "remoteJid and messageId required" }, 400);
      }
      const verifiedRecipient = await verifyOutboundRecipient(
        remoteJid,
        studentId,
      );
      if (!verifiedRecipient.ok) {
        return json(verifiedRecipientError(verifiedRecipient.code), 409);
      }
      const effectiveDeleteJid = verifiedRecipient.remoteJid;

      const deleteRes = await fetch(
        `${evoUrl}/chat/deleteMessageForEveryone/${instanceName}`,
        {
          method: "DELETE",
          headers: evoHeaders,
          body: JSON.stringify({
            id: msgExtId,
            remoteJid: effectiveDeleteJid,
            fromMe: true,
          }),
        },
      );

      if (!deleteRes.ok) {
        const errText = await deleteRes.text();
        const issue = providerIssueFromResponse(deleteRes.status, errText);
        console.error(
          "delete-message error:",
          sanitizeProviderErrorForLog(deleteRes.status, issue, errText),
        );
        return json(
          {
            error: "Failed to delete message",
            details: providerErrorDetails(deleteRes.status, issue, errText),
          },
          502,
        );
      }

      // Remove from database
      if (deleteChatId && msgExtId) {
        await adminClient.from("whatsapp_messages").delete().eq(
          "message_id_external",
          msgExtId,
        ).eq("chat_id", deleteChatId);
      }

      return json({ success: true });
    }

    // ─── FETCH EXTERNAL BOT SETTINGS ───
    if (action === "fetch-bot-settings") {
      try {
        // Try Typebot integration first
        const tbRes = await fetch(`${evoUrl}/typebot/find/${instanceName}`, {
          headers: evoHeaders,
        });
        if (tbRes.ok) {
          const tbData = await tbRes.json();
          const isEnabled = tbData?.enabled === true ||
            tbData?.typebot?.enabled === true;
          return json({ source: "typebot", enabled: isEnabled, data: tbData });
        }
      } catch { /* not available */ }

      try {
        // Try generic bot/settings endpoint
        const settingsRes = await fetch(
          `${evoUrl}/settings/find/${instanceName}`,
          { headers: evoHeaders },
        );
        if (settingsRes.ok) {
          const settingsData = await settingsRes.json();
          const rejectCall = settingsData?.rejectCall === true ||
            settingsData?.settings?.rejectCall === true;
          const msgOnReject = settingsData?.msgCall ||
            settingsData?.settings?.msgCall || "";
          const readMessages = settingsData?.readMessages === true ||
            settingsData?.settings?.readMessages === true;
          return json({
            source: "settings",
            enabled: rejectCall || readMessages,
            rejectCall,
            msgOnReject,
            readMessages,
            data: settingsData,
          });
        }
      } catch { /* not available */ }

      return json({ source: "none", enabled: false });
    }

    // ─── DISABLE EXTERNAL BOT ───
    if (action === "disable-external-bot") {
      const results: string[] = [];

      // Disable Typebot integration
      try {
        const tbRes = await fetch(
          `${evoUrl}/typebot/changeStatus/${instanceName}`,
          {
            method: "PUT",
            headers: evoHeaders,
            body: JSON.stringify({ status: "delete" }),
          },
        );
        if (tbRes.ok) results.push("typebot disabled");
      } catch { /* not available */ }

      // Reset instance settings (disable auto-replies, reject calls etc)
      try {
        const setRes = await fetch(`${evoUrl}/settings/set/${instanceName}`, {
          method: "POST",
          headers: evoHeaders,
          body: JSON.stringify({
            rejectCall: false,
            msgCall: "",
            readMessages: false,
            readStatus: false,
          }),
        });
        if (setRes.ok) results.push("settings reset");
      } catch { /* not available */ }

      return json({ success: true, results });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    if (err instanceof LoginPreflightError) return json(verifiedRecipientError(err.code),err.status);
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error("whatsapp-manager error:", err);
    return json({ error: "Internal error", details: String(err) }, 500);
  }
});
