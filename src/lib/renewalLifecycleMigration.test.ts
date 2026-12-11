import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync("supabase/migrations/20261211010000_renewal_lifecycle_and_trigger.sql", "utf8");

describe("renewal lifecycle and trigger migration", () => {
  it("expires awaiting_training enrollments like active ones and keeps refunds out of OVERDUE", () => {
    expect(sql).toContain("where e.status in ('active', 'awaiting_training')");
    expect(sql).toMatch(/'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'DELETED', 'CANCELLED'/);
    expect(sql).toContain("perform public.process_automation_triggers();");
  });

  it("only fires for an active renewal_due flow, once per enrollment and stage", () => {
    expect(sql).toContain("f.is_active and f.trigger_type = 'renewal_due'");
    expect(sql).toContain("'renewal_due:'||c.enrollment_id::text||':'||c.stage");
    expect(sql).toMatch(/not exists\(select 1 from public\.flow_sessions fs where fs\.flow_id=c\.flow_id\s+and fs\.context->>'automation_key'=/);
    expect(sql).toContain("st.days_left between -10 and -3");
    expect(sql).toContain("pay.renewal_of_enrollment_id = st.id");
  });

  it("refuses to patch a changed automation function instead of guessing", () => {
    expect(sql).toContain("raise exception 'process_automation_triggers definition changed; renewal trigger not applied'");
    expect(sql).toContain("revoke all on function public.renewal_due_candidates(date) from public, anon, authenticated;");
  });
});
