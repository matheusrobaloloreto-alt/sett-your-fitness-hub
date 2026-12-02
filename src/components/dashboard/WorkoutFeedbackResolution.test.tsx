import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkoutFeedbackDashboardCard } from "./OperationalDashboardCards";
import { feedbackIsPending, validResolutionNote, type DashboardFeedbackResolution } from "@/lib/dashboardFeedback";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), invoke: vi.fn(), success: vi.fn(), error: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { ...mocks, functions: { invoke: mocks.invoke } } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
const scope = { companyId: "company-a", actorId: "teacher-a", role: "trainer" };
const other = { ...scope, companyId: "company-b" };
const row = { id: "feedback-a", student_id: "student-a", workout_title: "Treino A", created_at: "2026-12-02T10:00:00Z", pain_areas: ["joelho"], trainer_replied_at: "2026-12-02T11:00:00Z", students: { full_name: "Synthetic" } };
const receipt: DashboardFeedbackResolution = { feedback_id: row.id, company_id: scope.companyId, student_id: row.student_id, resolved_at: "2026-12-02T12:00:00Z", resolved_by: scope.actorId, resolution_note: "Revisei o treino e reduzi a amplitude." };
let saved: DashboardFeedbackResolution[] = [];
let metadataError = false;
beforeEach(() => {
  vi.clearAllMocks(); saved = []; metadataError = false;
  const channel = { on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() };
  mocks.channel.mockReturnValue(channel);
  mocks.from.mockImplementation(table => {
    const builder = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(),
      then: (resolve: (x: unknown) => unknown) => Promise.resolve({ data: table === "workout_feedback_resolutions" ? saved : [], error: metadataError ? new Error("metadata unavailable") : null }).then(resolve),
    };
    return builder;
  });
  mocks.rpc.mockImplementation(async (name, args) => name === "pending_workout_feedback"
    ? { data: args._company_id === scope.companyId && !saved.length ? [row] : [], error: null }
    : { data: receipt, error: null });
});
function setup(writable = true, selected = scope) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const page = (s = selected, write = writable) => <QueryClientProvider client={client}><MemoryRouter>
    <WorkoutFeedbackDashboardCard scope={s} routePrefix="trainer" allowStudentNavigation={write} allowWhatsApp />
  </MemoryRouter></QueryClientProvider>;
  return { client, page, ...render(page()) };
}
async function confirmForm() {
  fireEvent.click(await screen.findByRole("button", { name: "Marcar ajuste como resolvido" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Providência tomada após revisar o treino" }), { target: { value: receipt.resolution_note } });
  fireEvent.click(screen.getByRole("checkbox"));
}
describe("B3 professor resolution", () => {
  it("keeps replied pain/adjustment pending and preserves nonadjustment and historic reviewed semantics", () => {
    expect(feedbackIsPending(row)).toBe(true);
    expect(feedbackIsPending({ ...row, pain_areas: [] })).toBe(false);
    const origin = { feedback_id: row.id, has_original: true, needs_adjustment: true, reviewed_at: null, reaction_attempted_at: "2026-12-02" };
    expect(feedbackIsPending({ ...row, pain_areas: [] }, origin)).toBe(true);
    expect(feedbackIsPending(row, { ...origin, reviewed_at: "2026-12-02" })).toBe(false);
    expect(feedbackIsPending(row, origin, receipt)).toBe(false);
    expect(validResolutionNote("👍👍👍👍👍👍👍👍👍👍👍👍👍👍👍")).toBe(false);
  });
  it("reads only server-selected pending pages, never the company's full feedback table", async () => {
    setup(); await screen.findByText("Synthetic");
    expect(mocks.rpc).toHaveBeenCalledWith("pending_workout_feedback", { _company_id: scope.companyId, _student_ids: null, _offset: 0, _limit: 500 });
    expect(mocks.from).not.toHaveBeenCalledWith("workout_feedback");
    expect(screen.getByText(/Ajuste pendente/)).toBeVisible();
  });
  it("requires explicit review confirmation and meaningful note, then closes only after a full persisted receipt", async () => {
    mocks.rpc.mockImplementation(async name => {
      if (name === "pending_workout_feedback") return { data: saved.length ? [] : [row], error: null };
      saved = [receipt]; return { data: receipt, error: null };
    });
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Marcar ajuste como resolvido" }));
    const confirm = screen.getByRole("button", { name: "Confirmar resolução" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: receipt.resolution_note } });
    expect(confirm).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(confirm).toBeEnabled(); fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByText("Synthetic")).toBeNull());
    expect(mocks.rpc).toHaveBeenCalledWith("resolve_workout_feedback", { _company_id: scope.companyId, _feedback_id: row.id, _resolution_note: receipt.resolution_note, _training_reviewed: true });
    expect(mocks.invoke).not.toHaveBeenCalled();
  });
  it.each([
    { data: null, error: null },
    { data: { resolved_at: receipt.resolved_at }, error: null },
    { data: { ...receipt, company_id: "wrong-company" }, error: null },
    { data: null, error: { message: "Network acknowledgement lost" } },
  ])("keeps pending and preserves draft after incomplete/lost ACK %j", async result => {
    mocks.rpc.mockImplementation(async name => name === "pending_workout_feedback" ? { data: [row], error: null } : result);
    setup(); await confirmForm(); fireEvent.click(screen.getByRole("button", { name: "Confirmar resolução" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(screen.getByText("Synthetic")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue(receipt.resolution_note);
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("keeps local pending after a lost receipt even if the server has committed, until a new confirmed read or replay", async () => {
    mocks.rpc.mockImplementation(async name => {
      if (name === "pending_workout_feedback") return { data: saved.length ? [] : [row], error: null };
      saved = [receipt]; return { data: null, error: null };
    });
    setup(); await confirmForm(); fireEvent.click(screen.getByRole("button", { name: "Confirmar resolução" }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(screen.getByText("Synthetic")).toBeVisible();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "pending_workout_feedback")).toHaveLength(1);
    expect(mocks.success).not.toHaveBeenCalled();
  });
  it("offers no writes in a read-only context even if WhatsApp is available", async () => {
    setup(false); await screen.findByText("Synthetic");
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.rpc.mock.calls.every(([name]) => name === "pending_workout_feedback")).toBe(true);
  });
  it("keeps replied origin-only adjustment visible when origins fail, with resolution disabled", async () => {
    metadataError = true;
    mocks.rpc.mockResolvedValue({ data: [{ ...row, pain_areas: [], needs_adjustment: true }], error: null });
    setup(); await screen.findByText("Synthetic");
    await waitFor(() => expect(mocks.from).toHaveBeenCalledWith("workout_feedback_whatsapp_origins"));
    expect(screen.getByText(/Ajuste pendente/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Marcar ajuste como resolvido" })).toBeNull();
  });
  it("fails closed when status metadata cannot be read", async () => {
    metadataError = true; setup(); await screen.findByText("Synthetic");
    await waitFor(() => expect(mocks.from).toHaveBeenCalledWith("workout_feedback_resolutions"));
    expect(screen.queryByRole("button", { name: "Marcar ajuste como resolvido" })).toBeNull();
    expect(screen.getByText(/Ajuste pendente/)).toBeVisible();
  });
  it.each([false, true])("ignores stale completion/errors after company change (failure=%s)", async failure => {
    let finish!: (x: unknown) => void;
    mocks.rpc.mockImplementation((name, args) => name === "pending_workout_feedback"
      ? Promise.resolve({ data: args._company_id === scope.companyId ? [row] : [], error: null })
      : new Promise(resolve => { finish = resolve; }));
    const view = setup(); await confirmForm(); fireEvent.click(screen.getByRole("button", { name: "Confirmar resolução" }));
    await waitFor(() => expect(finish).toBeTypeOf("function"));
    view.rerender(view.page(other));
    await screen.findByText("Nenhum feedback de treino aguardando resposta.");
    await act(async () => finish(failure ? { data: null, error: { message: "old company failure" } } : { data: receipt, error: null }));
    expect(mocks.success).not.toHaveBeenCalled(); expect(mocks.error).not.toHaveBeenCalled();
    expect(view.client.getQueryData(["dashboard-workout-feedback", other])).toEqual([]);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});
