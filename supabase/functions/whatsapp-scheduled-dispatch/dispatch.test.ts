import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { dispatchScheduledMessage, scheduledErrorCode, type ScheduledRow } from "./dispatch.ts";

type Tables = Record<string, Record<string, unknown>[]>;

function fakeAdmin(tables: Tables) {
  const updates: { table: string; values: Record<string, unknown> }[] = [];
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let pendingUpdate: Record<string, unknown> | null = null;
    const rows = () => (tables[table] || []).filter((row) => filters.every(([key, value]) => row[key] === value));
    const builder: any = {
      select: () => builder,
      update: (values: Record<string, unknown>) => { pendingUpdate = values; return builder; },
      eq: (key: string, value: unknown) => {
        filters.push([key, value]);
        if (pendingUpdate && key === "status") {
          updates.push({ table, values: pendingUpdate });
          for (const row of rows()) Object.assign(row, pendingUpdate);
          return Promise.resolve({ error: null });
        }
        return builder;
      },
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
    };
    return builder;
  };
  return { admin: { from }, updates };
}

const baseRow = (): ScheduledRow => ({
  id: "s1", company_id: "c1", chat_id: "chat1", created_by: "u1", content: "Oi!",
  send_at: new Date(Date.now() - 60_000).toISOString(), attempts: 1,
});
const baseTables = (row: ScheduledRow): Tables => ({
  whatsapp_scheduled_messages: [{ ...row, status: "sending" }],
  whatsapp_chats: [{ id: "chat1", company_id: "c1", remote_jid: "5511999998888@s.whatsapp.net", instance_id: "i1" }],
  whatsapp_instances: [{ id: "i1", company_id: "c1", instance_name: "bn", status: "connected" }],
});

Deno.test("envia pela sequência com o autor e marca como enviada", async () => {
  const row = baseRow();
  const { admin, updates } = fakeAdmin(baseTables(row));
  let captured: any = null;
  const outcome = await dispatchScheduledMessage({
    admin, row, evoUrl: "https://evo", evoKey: "k",
    dispatch: async (args) => { captured = args; await args.beforeSend(); },
  });
  assertEquals(outcome, "sent");
  assertEquals(captured.occurrence, "scheduled:s1");
  assertEquals(captured.metadata.actorId, "u1");
  assertEquals(captured.parts, [{ id: "text", type: "text", text: "Oi!" }]);
  assertEquals(updates.at(-1)?.values.status, "sent");
});

Deno.test("não envia se a mensagem foi cancelada antes do envio", async () => {
  const row = baseRow();
  const tables = baseTables(row);
  tables.whatsapp_scheduled_messages[0].status = "cancelled";
  const { admin } = fakeAdmin(tables);
  let providerCalled = false;
  const outcome = await dispatchScheduledMessage({
    admin, row, evoUrl: "https://evo", evoKey: "k",
    dispatch: async (args) => { await args.beforeSend(); providerCalled = true; },
  });
  assertEquals(outcome, "failed");
  assertEquals(providerCalled, false);
});

Deno.test("falha sem enviar quando o WhatsApp está desconectado ou o envio venceu", async () => {
  const row = baseRow();
  const tables = baseTables(row);
  tables.whatsapp_instances[0].status = "disconnected";
  const disconnected = fakeAdmin(tables);
  assertEquals(await dispatchScheduledMessage({ admin: disconnected.admin, row, evoUrl: "https://evo", evoKey: "k", dispatch: async () => { throw new Error("should not send"); } }), "failed");
  assertEquals(disconnected.updates.at(-1)?.values.error_code, "whatsapp_disconnected");

  const late = { ...baseRow(), send_at: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() };
  const expired = fakeAdmin(baseTables(late));
  assertEquals(await dispatchScheduledMessage({ admin: expired.admin, row: late, evoUrl: "https://evo", evoKey: "k", dispatch: async () => { throw new Error("should not send"); } }), "failed");
  assertEquals(expired.updates.at(-1)?.values.error_code, "expired");
});

Deno.test("grupos e contatos sem número não são agendáveis", async () => {
  const row = baseRow();
  const tables = baseTables(row);
  tables.whatsapp_chats[0].remote_jid = "1203630@g.us";
  const { admin, updates } = fakeAdmin(tables);
  assertEquals(await dispatchScheduledMessage({ admin, row, evoUrl: "https://evo", evoKey: "k", dispatch: async () => {} }), "failed");
  assertEquals(updates.at(-1)?.values.error_code, "recipient_unsupported");
});

Deno.test("códigos de erro nunca carregam texto do provedor", () => {
  assertEquals(scheduledErrorCode(new Error("dispatch_uncertain")), "dispatch_uncertain");
  assertEquals(scheduledErrorCode(new Error("Falha 500: {\"token\":\"x\"}")), "dispatch_failed");
});

Deno.test("assina com o nome de quem agendou quando 'Assinar mensagens' estava ligado", async () => {
  const row = { ...baseRow(), sign_messages: true };
  const tables = baseTables(row);
  tables.profiles = [{ user_id: "u1", full_name: "Ana Souza" }];
  const { admin } = fakeAdmin(tables);
  let text = "";
  assertEquals(await dispatchScheduledMessage({ admin, row, evoUrl: "https://evo", evoKey: "k", dispatch: async (args) => { text = args.parts[0].text; } }), "sent");
  assertEquals(text, "*Ana Souza*\nOi!");

  const noName = fakeAdmin(baseTables(row));
  assertEquals(await dispatchScheduledMessage({ admin: noName.admin, row, evoUrl: "https://evo", evoKey: "k", dispatch: async () => { throw new Error("should not send"); } }), "failed");
  assertEquals(noName.updates.at(-1)?.values.error_code, "signature_name_missing");
});
