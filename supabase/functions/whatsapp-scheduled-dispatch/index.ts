import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchScheduledMessage, type ScheduledRow } from "./dispatch.ts";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function safeEqual(left: string, right: string) {
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return diff === 0;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const expectedSecret = Deno.env.get("AUTOMATION_CRON_SECRET") || "";
  if (!expectedSecret) return json({ error: "Dispatcher is not configured" }, 503);
  if (!safeEqual(expectedSecret, request.headers.get("x-cron-secret") || "")) return json({ error: "Unauthorized" }, 401);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ error: "Supabase service configuration missing" }, 503);
  const admin = createClient(supabaseUrl, serviceKey);
  const evoUrl = (Deno.env.get("EVOLUTION_API_URL") || "").replace(/\/$/, "");
  const evoKey = Deno.env.get("EVOLUTION_API_KEY") || "";

  const claim = await admin.rpc("claim_due_whatsapp_scheduled_messages", { _limit: 20 });
  if (claim.error) return json({ error: "Unable to claim scheduled messages" }, 500);
  const rows = (claim.data || []) as ScheduledRow[];
  const summary = { claimed: rows.length, sent: 0, failed: 0 };
  // Em sequência: mesma instância do WhatsApp, sem rajada no provedor.
  for (const row of rows) {
    const outcome = await dispatchScheduledMessage({ admin, row, evoUrl, evoKey });
    summary[outcome] += 1;
  }
  return json(summary);
});
