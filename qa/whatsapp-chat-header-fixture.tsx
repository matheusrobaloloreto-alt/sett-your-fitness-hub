/* eslint-disable react-refresh/only-export-components */
// Real WhatsAppChat in the same box as the side panel, with synthetic data only.
import React from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { unrestrictedMasterFeatures } from "../src/lib/companyFeatureEntitlements";
import { AuthProvider, useAuth } from "../src/hooks/useAuth";
import { MasterProvider, useMaster } from "../src/contexts/MasterContext";
import { ThemeProvider } from "../src/contexts/ThemeContext";
import { TooltipProvider } from "../src/components/ui/tooltip";
import WhatsAppChat from "../src/pages/admin/WhatsAppChat";
import { supabase } from "../src/integrations/supabase/client";
import "../src/index.css";

const companyId = "20000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000001";
const now = "2026-12-20T12:00:00.000Z";
const params = new URLSearchParams(location.search);
const linked = params.get("linked") !== "0";
const labels = (params.get("labels") || "").split(",").filter(Boolean);
const company = { id: companyId, name: "Empresa QA", tier: "advanced", slug: "qa" };

const rows: Record<string, any[]> = {
  companies: [company],
  company_members: [{ company_id: companyId, user_id: userId, companies: company }],
  profiles: [{ user_id: userId, full_name: "Profissional QA de Nome Comprido" }],
  user_roles: [{ user_id: userId, role: "admin" }],
  students: [{ id: "student-qa", company_id: companyId, full_name: "Contato Sintetico Marques", whatsapp: "5548999990001", status: "active" }],
  whatsapp_chats: [{
    id: "chat-qa", company_id: companyId, remote_jid: "5548999990001@s.whatsapp.net", student_id: linked ? "student-qa" : null,
    contact_name: "Contato Sintetico Marques", unread_count: 0, last_message_at: now, history_synced_at: now, is_archived: false,
    attendance_status: "waiting", assigned_user_id: userId,
  }],
  whatsapp_labels: labels.map((name, index) => ({ id: `label-${index}`, company_id: companyId, name, color: index ? "#10b981" : "#f59e0b" })),
  whatsapp_chat_labels: labels.map((_, index) => ({ chat_id: "chat-qa", label_id: `label-${index}` })),
};

class Query {
  private filters: Array<(row: any) => boolean> = [];
  private one = false;
  constructor(private table: string) {}
  select() { return this; }
  eq(column: string, value: any) { this.filters.push((row) => !(column in row) || row[column] === value); return this; }
  in(column: string, value: any[]) { this.filters.push((row) => !(column in row) || value.includes(row[column])); return this; }
  neq() { return this; }
  is() { return this; }
  not() { return this; }
  or() { return this; }
  ilike() { return this; }
  order() { return this; }
  limit() { return this; }
  range() { return this; }
  lt() { return this; }
  lte() { return this; }
  gt() { return this; }
  gte() { return this; }
  insert() { return this; }
  update() { return this; }
  upsert() { return this; }
  delete() { return this; }
  abortSignal() { return this; }
  single() { this.one = true; return this; }
  maybeSingle() { this.one = true; return this; }
  then(resolve: any, reject: any) {
    const result = (rows[this.table] || []).filter((row) => this.filters.every((filter) => filter(row)))
      .map((row) => this.table === "whatsapp_chats" ? { ...row, student: rows.students.find((student) => student.id === row.student_id) || null } : { ...row });
    return Promise.resolve({ data: this.one ? result[0] || null : result, error: null, count: result.length }).then(resolve, reject);
  }
}

const session = { access_token: "mock-chat-header-session", user: { id: userId, app_metadata: {}, user_metadata: {}, aud: "authenticated", created_at: now } };
(supabase as any).auth = {
  getSession: async () => ({ data: { session }, error: null }),
  getUser: async () => ({ data: { user: session.user }, error: null }),
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
  signOut: async () => ({ error: null }),
};
const define = (key: string, value: unknown) => Object.defineProperty(supabase, key, { configurable: true, value });
define("from", (table: string) => new Query(table));
define("rpc", async (name: string) => {
  if (name === "get_company_feature_entitlements") {
    return { data: { company_id: companyId, tier: "advanced", source: "legacy", version: 0, catalog_version: null, adopted_tier: null, features: unrestrictedMasterFeatures }, error: null };
  }
  return { data: name === "get_user_role" ? "master" : true, error: null };
});
define("functions", { invoke: async () => ({ data: { ok: true }, error: null }) });
define("channel", () => { const channel = { on: () => channel, subscribe: () => channel, unsubscribe() {} }; return channel; });
define("removeChannel", () => {});
localStorage.setItem("master_viewing_company", JSON.stringify(company));

function Ready() {
  const { loading } = useAuth();
  const { contextLoading } = useMaster();
  if (loading || contextLoading) return <div>Carregando QA...</div>;
  return (
    <MemoryRouter initialEntries={["/admin/students/student-qa"]}>
      <div className="fixed inset-y-0 right-0 flex h-dvh flex-col overflow-hidden border-l border-border bg-card" style={{ width: innerWidth < 640 || params.get("full") === "1" ? "100%" : "min(96vw, 1100px)" }}>
        <WhatsAppChat embedded />
      </div>
    </MemoryRouter>
  );
}
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><TooltipProvider><AuthProvider><MasterProvider><ThemeProvider><Ready /></ThemeProvider></MasterProvider></AuthProvider></TooltipProvider></QueryClientProvider>,
);
