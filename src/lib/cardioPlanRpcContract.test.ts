import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

describe("cardio plan editor RPC contract", () => {
  it("authorizes staff and matches plan, student and company inside the database", () => {
    const migration = readFileSync(
      resolve(root, "supabase/migrations/20260825150000_update_running_plan_draft_rpc.sql"),
      "utf8",
    );
    const client = readFileSync(resolve(root, "src/lib/cardioPlanPersistence.ts"), "utf8");

    expect(migration).toContain("security definer");
    expect(migration).toContain("set search_path = public");
    expect(migration).toContain("public.is_company_staff(v_actor, _company_id)");
    expect(migration).toContain("rp.id = _plan_id");
    expect(migration).toContain("rp.student_id = _student_id");
    expect(migration).toContain("rp.company_id = _company_id");
    expect(migration).toContain("pg_column_size(_plan) > 1048576");
    expect(migration).toContain("Cada semana precisa conter entre 1 e 14 sessões");
    expect(migration).toContain("volume_hours");
    expect(migration).toContain("weeks = v_weeks");
    expect(migration).toContain("revoke all on function public.update_running_plan_draft(uuid, uuid, uuid, jsonb) from public, anon");
    expect(client).toContain('db.rpc("update_running_plan_draft"');
  });
});
