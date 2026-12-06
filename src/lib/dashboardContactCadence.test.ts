import { describe, expect, it } from "vitest";
import { getCadencePendingAt, selectContactCadenceRows, type OperationalCadenceRow } from "./dashboardContactCadence";

const now = Date.parse("2026-11-30T12:00:00Z");
const date = (days: number) => new Date(now - days * 86_400_000).toISOString();
const row = (patch: Partial<OperationalCadenceRow> = {}): OperationalCadenceRow => ({
  chat_id: "chat", contact_name: null, student_id: "student", student_name: "Aluno",
  student_status: "active", first_unanswered_at: date(3), last_team_message_at: date(120),
  chat_created_at: date(200), unanswered: true, without_team_message: true, ...patch,
});

describe("dashboard contact cadence partitions", () => {
  it("uses the selected reason clock even when both flags are present", () => {
    expect(selectContactCadenceRows([row()], { now })).toHaveLength(1);
    expect(selectContactCadenceRows([row()], { now, reason: "without_team_message" })).toHaveLength(0);
    expect(selectContactCadenceRows([row()], { now, reason: "without_team_message", age: "old" })).toHaveLength(1);
  });

  it("partitions the exact 90 day boundary without overlap", () => {
    const rows = [row({ chat_id: "boundary", first_unanswered_at: date(90) }), row()];
    expect(selectContactCadenceRows(rows, { now }).map(item => item.chat_id)).toEqual(["chat"]);
    expect(selectContactCadenceRows(rows, { now, age: "old" }).map(item => item.chat_id)).toEqual(["boundary"]);
  });

  it("keeps unknown dates visible without borrowing the other reason clock", () => {
    const unknown = row({ first_unanswered_at: "invalid" });
    expect(getCadencePendingAt(unknown, "unanswered")).toBeNull();
    expect(selectContactCadenceRows([unknown], { now })).toHaveLength(1);
    expect(selectContactCadenceRows([unknown], { now, age: "old" })).toHaveLength(0);
  });

  it("separates unlinked contacts and removes rows whose RPC flags are cleared", () => {
    const rows = [row(), row({ chat_id: "contact", student_id: null }),
      row({ chat_id: "answered", unanswered: false, without_team_message: false })];
    expect(selectContactCadenceRows(rows, { now }).map(item => item.chat_id)).toEqual(["chat"]);
    expect(selectContactCadenceRows(rows, { now, audience: "unlinked" }).map(item => item.chat_id)).toEqual(["contact"]);
  });
});
