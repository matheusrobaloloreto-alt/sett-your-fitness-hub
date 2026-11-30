import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OperationalContactCadenceCard } from "./OperationalDashboardCards";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { ...mocks, functions: { invoke: vi.fn() } } }));
const scope = { companyId: "company-a", actorId: "actor-a", role: "admin" };
const recent = new Date(Date.now() - 3 * 86400000).toISOString();
const old = new Date(Date.now() - 120 * 86400000).toISOString();
const pending = (chat_id: string, student_id: string | null, since = recent) => ({
  chat_id, student_id, student_name: student_id ? chat_id : null, contact_name: chat_id,
  student_status: student_id ? "active" : null, first_unanswered_at: since, last_unanswered_at: since,
  last_team_message_at: since, chat_created_at: since, unanswered: true, without_team_message: false,
});
let rows: ReturnType<typeof pending>[];
let events: { filter: { event: string }; callback: (event: { new: Record<string, unknown> }) => void }[];
let metadataCalls: { table: string; eq: unknown[][]; in: unknown[][] }[];
let client: QueryClient;
const renderCard = () => render(<QueryClientProvider client={client}><MemoryRouter>
  <OperationalContactCadenceCard scope={scope} routePrefix="admin" />
</MemoryRouter></QueryClientProvider>);
const emit = async (patch: Record<string, unknown>) => {
  const listener = events.find(event => event.filter.event === "UPDATE")!;
  await act(async () => listener.callback({ new: { company_id: "company-a", type: "text", is_from_me: true,
    message_id_external: "receipt-a", sender_id: "actor-a", origin: "panel_manual", ...patch } }));
};

beforeEach(() => {
  rows = [pending("Aluno atual", "student-a")]; events = []; metadataCalls = [];
  mocks.rpc.mockReset().mockImplementation(() => ({ order: () => ({ range: async () => ({ data: rows, error: null }) }) }));
  mocks.from.mockReset().mockImplementation((table: string) => {
    const call = { table, eq: [] as unknown[][], in: [] as unknown[][] }; metadataCalls.push(call);
    const result = table === "students" ? [{ id: "student-a", assigned_trainer_id: "trainer-a" }]
      : table === "company_members" ? [{ user_id: "trainer-a" }] : [{ user_id: "trainer-a", full_name: "Treinador de teste" }];
    const q = { select: vi.fn().mockReturnThis(), eq: vi.fn((...args: unknown[]) => { call.eq.push(args); return q; }),
      in: vi.fn((...args: unknown[]) => { call.in.push(args); return q; }), order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: result, error: null }), then: (resolve: (value: unknown) => void) => resolve({ data: result, error: null }) };
    return q;
  });
  const realtime = { on: vi.fn((_type, filter, callback) => { events.push({ filter, callback }); return realtime; }),
    subscribe: vi.fn().mockReturnThis() };
  mocks.channel.mockReset().mockReturnValue(realtime);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
});

describe("cadence queue through its mounted component", () => {
  it("separates recent students, unlinked contacts and old history without losing entries", async () => {
    rows = [pending("Aluno atual", "student-a"), pending("Aluno antigo", "student-b", old),
      pending("Contato atual", null), pending("Contato antigo", null, old)];
    renderCard();
    await screen.findByText("Aluno atual");
    expect(screen.queryByText("Aluno antigo")).not.toBeInTheDocument();
    expect(screen.queryByText("Contato atual")).not.toBeInTheDocument();
    expect(await screen.findByText(/Treinador de teste/)).toBeVisible();
    expect(screen.getByText(/Status: Ativo/)).toBeVisible();
    expect(screen.getByText(/Pendência desde/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Histórico antigo/ }));
    expect(screen.getByText("Aluno antigo")).toBeVisible();
    expect(screen.queryByText("Aluno atual")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Contatos sem vínculo/ }));
    expect(screen.getByText("Contato antigo")).toBeVisible();
    expect(screen.queryByText("Aluno antigo")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Recentes/ }));
    expect(screen.getByText("Contato atual")).toBeVisible();
    expect(screen.queryByText("Contato antigo")).not.toBeInTheDocument();
    const studentQuery = metadataCalls.find(call => call.table === "students")!;
    expect(studentQuery.eq).toContainEqual(["company_id", "company-a"]);
    expect(metadataCalls.find(call => call.table === "company_members")!.eq).toContainEqual(["company_id", "company-a"]);
    expect(metadataCalls.find(call => call.table === "profiles")!.in).toContainEqual(["user_id", ["trainer-a"]]);
  });

  it("removes only the replied conversation after an acknowledged send and RPC refresh", async () => {
    rows.push(pending("Outra conversa", "student-b"));
    renderCard(); await screen.findByText("Aluno atual");
    await emit({ status: "accepted" });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Aluno atual")).toBeVisible();
    rows = [{ ...pending("Aluno atual", "student-a"), unanswered: false, without_team_message: false }, pending("Outra conversa", "student-b")];
    await emit({ status: "accepted", provider_status: "SERVER_ACK", provider_status_at: new Date().toISOString() });
    await waitFor(() => expect(screen.queryByText("Aluno atual")).not.toBeInTheDocument());
    expect(screen.getByText("Outra conversa")).toBeVisible();
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });

  it("keeps unanswered after automation, and reintroduces it after a later failed receipt", async () => {
    renderCard(); await screen.findByText("Aluno atual");
    await emit({ origin: "automation", sender_id: null, status: "delivered" });
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledTimes(2));
    expect(screen.getByText("Aluno atual")).toBeVisible();
    rows = [{ ...pending("Aluno atual", "student-a"), unanswered: false, without_team_message: false }];
    await emit({ status: "sent" });
    await waitFor(() => expect(screen.queryByText("Aluno atual")).not.toBeInTheDocument());
    rows = [pending("Aluno atual", "student-a")];
    await emit({ status: "failed", failed_at: new Date().toISOString() });
    expect(await screen.findByText("Aluno atual")).toBeVisible();
  });

  it("automation clears the seven-day list but leaves the human response pending", async () => {
    rows = [{ ...pending("Aluno atual", "student-a"), without_team_message: true }];
    renderCard(); await screen.findByText("Aluno atual");
    fireEvent.click(screen.getByRole("button", { name: "Sem mensagem há 7 dias" }));
    expect(screen.getByText("Aluno atual")).toBeVisible();
    rows = [pending("Aluno atual", "student-a")];
    await emit({ origin: "automation", sender_id: null, status: "delivered" });
    await waitFor(() => expect(screen.queryByText("Aluno atual")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Sem resposta há 24h" }));
    expect(screen.getByText("Aluno atual")).toBeVisible();
  });

  it("keeps pending conversations visible if trainer metadata fails", async () => {
    mocks.from.mockImplementation(() => {
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q,
        range: async () => ({ data: null, error: new Error("synthetic metadata failure") }) };
      return q;
    });
    renderCard(); await screen.findByText("Aluno atual");
    expect(await screen.findByText(/Não foi possível carregar os treinadores/)).toBeVisible();
    expect(screen.getByText("Aluno atual")).toBeVisible();
    expect(screen.getByRole("link", { name: "Abrir conversa" })).toHaveAttribute("href", "/admin/whatsapp-chat");
  });

  it("does not read a trainer profile outside the selected company", async () => {
    mocks.from.mockImplementation((table: string) => {
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q,
        range: async () => ({ data: table === "students" ? [{ id: "student-a", assigned_trainer_id: "foreign-trainer" }] : [], error: null }) };
      return q;
    });
    renderCard(); await screen.findByText("Aluno atual");
    await waitFor(() => expect(screen.getByText(/Treinador: Nome não disponível/)).toBeVisible());
    expect(mocks.from.mock.calls.map(([table]) => table)).not.toContain("profiles");
  });

});
