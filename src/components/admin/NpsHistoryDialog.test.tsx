import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const api = vi.hoisted(() => ({
  calls: [] as { table: string; filters: string[]; cursor: string; limit: number }[],
  rows: [] as Record<string, unknown>[], fail: "", hook: null as null | (() => Promise<unknown>),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from(table: string) {
  const call = { table, filters: [] as string[], cursor: "", limit: 21 };
  const q = {
    select: () => q, order: () => q, in: () => q,
    eq: (key: string, value: string) => { call.filters.push(`${key}:${value}`); return q; },
    limit: (limit: number) => { call.limit = limit; return q; },
    or: (cursor: string) => { call.cursor = cursor; return q; },
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => {
      api.calls.push(call);
      if (api.hook && table === "cycle_feedback") return api.hook().then(resolve, reject);
      return Promise.resolve({ data: table === "students" ? [{ id: "student-1", full_name: "Aluna de teste" }] : api.rows.slice(call.cursor ? api.rows.findIndex(row => row.id === call.cursor.split("id.lt.")[1].slice(0, -1)) + 1 : 0, (call.cursor ? api.rows.findIndex(row => row.id === call.cursor.split("id.lt.")[1].slice(0, -1)) + 1 : 0) + call.limit), error: api.fail === table ? { message: "private error" } : null }).then(resolve, reject);
    },
  };
  return q;
} } }));
import { NpsHistoryDialog } from "./NpsHistoryDialog";
beforeEach(() => {
  api.calls = []; api.fail = ""; api.hook = null;
  api.rows = Array.from({ length: 25 }, (_, index) => ({ id: `feedback-${index}`, student_id: "student-1", nps: index % 11, applied: true, goals_aligned: false, wants_adjustment: index === 0, adjustment_notes: "Ajustar a rotina", created_at: "2026-11-01T12:00:00Z" }));
});
afterEach(cleanup);
const mount = (open = true, companyId: string | null = "company-a") => render(<NpsHistoryDialog open={open} companyId={companyId} onOpenChange={vi.fn()} />);
describe("Dashboard NPS history", () => {
  it("reads reviewed responses too, preserves a zero score and paginates without expanding the page", async () => {
    mount();
    expect((await screen.findAllByText("NPS 0/10")).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("article")).toHaveLength(20);
    expect(screen.getAllByText("Revisado", { exact: false })).toHaveLength(20);
    expect(screen.getByText("Ajustar a rotina")).toBeInTheDocument();
    expect(api.calls.every(call => call.filters.includes("company_id:company-a"))).toBe(true);
    expect(api.calls.some(call => call.filters.some(value => value.startsWith("applied:")))).toBe(false);
    api.rows.unshift({ ...api.rows[0], id: "newer-feedback" });
    fireEvent.click(screen.getByRole("button", { name: "Carregar mais respostas" }));
    await waitFor(() => expect(screen.getAllByRole("article")).toHaveLength(25));
    expect(screen.queryByRole("button", { name: "Carregar mais respostas" })).not.toBeInTheDocument();
    expect(api.calls.filter(call => call.table === "cycle_feedback").map(call => call.limit)).toEqual([21, 21]);
    expect(api.calls.filter(call => call.table === "cycle_feedback")[1].cursor).toContain("id.lt.feedback-19");
  });
  it("does not request a closed history or an unscoped company", () => {
    const view = mount(false); expect(api.calls).toHaveLength(0);
    view.rerender(<NpsHistoryDialog open companyId={null} onOpenChange={vi.fn()} />);
    expect(api.calls).toHaveLength(0);
  });
  it("keeps query failure distinct from an empty history and supports retry", async () => {
    api.fail = "cycle_feedback"; mount();
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar");
    expect(screen.queryByText("Nenhum feedback de ciclo registrado.")).not.toBeInTheDocument();
    api.fail = ""; fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await screen.findAllByRole("article"); expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("never shows feedback paired with stale or failed student names", async () => {
    api.fail = "students"; mount();
    await screen.findByRole("alert"); expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });
  it("discards a late response from a different company", async () => {
    let release: (value: unknown) => void = () => {};
    api.hook = () => new Promise(resolve => { release = resolve; });
    const view = mount(); await waitFor(() => expect(api.calls).toHaveLength(1));
    api.hook = null; api.rows = [];
    view.rerender(<NpsHistoryDialog open companyId="company-b" onOpenChange={vi.fn()} />);
    await screen.findByText("Nenhum feedback de ciclo registrado.");
    await act(async () => release({ data: [{ id: "old-feedback", student_id: "student-1", nps: 9 }], error: null }));
    expect(screen.queryByText("NPS 9/10")).not.toBeInTheDocument();
  });
});
