import { dispatchMessageSequence } from "../_shared/message-sequence.ts";
import { formatSignedWhatsAppMessage, normalizeWhatsAppSignatureName } from "../_shared/whatsappSignature.ts";

export type ScheduledRow = {
  id: string;
  company_id: string;
  chat_id: string;
  created_by: string | null;
  content: string;
  sign_messages?: boolean | null;
  send_at: string;
  attempts: number;
};

export type DispatchOutcome = "sent" | "failed";

const DIRECT_JID = /^[1-9]\d{7,14}@s\.whatsapp\.net$/;
const EXPIRY_MS = 6 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;

/** Só códigos curtos e conhecidos chegam ao banco e à tela; nada do provedor vaza. */
export function scheduledErrorCode(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || "");
  if (/^[a-z][a-z0-9_]{2,60}$/.test(raw)) return raw;
  return "dispatch_failed";
}

async function finish(admin: any, row: ScheduledRow, status: DispatchOutcome, errorCode: string | null) {
  const update = status === "sent"
    ? { status, sent_at: new Date().toISOString(), error_code: null }
    : { status, error_code: errorCode };
  const { error } = await admin.from("whatsapp_scheduled_messages").update(update)
    .eq("id", row.id).eq("status", "sending");
  if (error) console.error("scheduled message finish failed", row.id, error.message?.slice(0, 120));
}

export async function dispatchScheduledMessage(args: {
  admin: any;
  row: ScheduledRow;
  evoUrl: string;
  evoKey: string;
  now?: number;
  dispatch?: typeof dispatchMessageSequence;
}): Promise<DispatchOutcome> {
  const { admin, row } = args;
  const now = args.now ?? Date.now();
  if (row.attempts > MAX_ATTEMPTS) {
    await finish(admin, row, "failed", "max_attempts");
    return "failed";
  }
  // Primeira tentativa muito atrasada (ex.: servidor parado): não envia fora de hora.
  if (row.attempts <= 1 && now - new Date(row.send_at).getTime() > EXPIRY_MS) {
    await finish(admin, row, "failed", "expired");
    return "failed";
  }
  if (!args.evoUrl || !args.evoKey) {
    await finish(admin, row, "failed", "whatsapp_provider_not_configured");
    return "failed";
  }

  const chatResult = await admin.from("whatsapp_chats").select("id, company_id, remote_jid, instance_id")
    .eq("id", row.chat_id).eq("company_id", row.company_id).maybeSingle();
  const chat = chatResult.data;
  if (chatResult.error || !chat) {
    await finish(admin, row, "failed", "chat_unavailable");
    return "failed";
  }
  if (!DIRECT_JID.test(String(chat.remote_jid || ""))) {
    await finish(admin, row, "failed", "recipient_unsupported");
    return "failed";
  }
  const instanceResult = await admin.from("whatsapp_instances").select("id, instance_name, status")
    .eq("id", chat.instance_id).eq("company_id", row.company_id).maybeSingle();
  const instance = instanceResult.data;
  if (instanceResult.error || !instance?.instance_name || instance.status !== "connected") {
    await finish(admin, row, "failed", "whatsapp_disconnected");
    return "failed";
  }

  // Mesma assinatura do envio imediato ("Assinar mensagens"), com o nome de quem agendou.
  let text = row.content;
  if (row.sign_messages) {
    const profile = row.created_by
      ? await admin.from("profiles").select("full_name").eq("user_id", row.created_by).maybeSingle()
      : { data: null, error: null };
    const name = normalizeWhatsAppSignatureName(String(profile.data?.full_name || ""));
    if (profile.error || !name) {
      await finish(admin, row, "failed", "signature_name_missing");
      return "failed";
    }
    text = formatSignedWhatsAppMessage(row.content, name);
  }

  try {
    await (args.dispatch ?? dispatchMessageSequence)({
      admin,
      companyId: row.company_id,
      chatId: chat.id,
      occurrence: `scheduled:${row.id}`,
      parts: [{ id: "text", type: "text", text }],
      recipient: chat.remote_jid,
      instanceName: instance.instance_name,
      evoUrl: args.evoUrl,
      evoKey: args.evoKey,
      metadata: { actorId: row.created_by, scheduledMessageId: row.id },
      beforeSend: async () => {
        const [current, currentChat, live] = await Promise.all([
          admin.from("whatsapp_scheduled_messages").select("status").eq("id", row.id).maybeSingle(),
          admin.from("whatsapp_chats").select("remote_jid, instance_id").eq("id", chat.id).eq("company_id", row.company_id).maybeSingle(),
          admin.from("whatsapp_instances").select("instance_name, status").eq("id", instance.id).eq("company_id", row.company_id).maybeSingle(),
        ]);
        if (current.error || current.data?.status !== "sending") throw new Error("schedule_cancelled");
        if (currentChat.error || currentChat.data?.remote_jid !== chat.remote_jid || currentChat.data?.instance_id !== instance.id) {
          throw new Error("recipient_changed");
        }
        if (live.error || live.data?.status !== "connected" || live.data?.instance_name !== instance.instance_name) {
          throw new Error("whatsapp_disconnected");
        }
      },
    });
  } catch (error) {
    await finish(admin, row, "failed", scheduledErrorCode(error));
    return "failed";
  }
  await finish(admin, row, "sent", null);
  return "sent";
}
