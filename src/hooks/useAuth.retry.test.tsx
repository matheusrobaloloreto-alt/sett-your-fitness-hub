import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const { session, rpc, rolesEq, membershipQuery, rolesQuery } = vi.hoisted(() => {
  const session = {
    access_token: "test-token",
    user: { id: "00000000-0000-4000-8000-000000000001" },
  };
  let calls = 0;
  // Primeira tentativa: rede caída (como o celular voltando do segundo plano).
  const rpc = vi.fn(async () => {
    calls += 1;
    return calls === 1
      ? { data: null, error: { message: "TypeError: Load failed" } }
      : { data: "student", error: null };
  });
  const rolesEq = vi.fn(async () => ({ data: [{ role: "student" }], error: null }));
  const rolesQuery: Record<string, unknown> = {};
  rolesQuery.select = vi.fn(() => rolesQuery);
  rolesQuery.eq = rolesEq;
  const membershipQuery: Record<string, unknown> = {};
  membershipQuery.select = vi.fn(() => membershipQuery);
  membershipQuery.eq = vi.fn(() => membershipQuery);
  let membershipCalls = 0;
  // A empresa também falha uma vez; o papel volta pelo fallback, mas a consulta deve ser refeita.
  membershipQuery.limit = vi.fn(async () => {
    membershipCalls += 1;
    return membershipCalls === 1
      ? { data: null, error: { message: "TypeError: Load failed" } }
      : { data: [{ company_id: "00000000-0000-4000-8000-000000000002" }], error: null };
  });
  return { session, rpc, rolesEq, membershipQuery, rolesQuery };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc,
    from: vi.fn((table: string) => (table === "user_roles" ? rolesQuery : membershipQuery)),
    auth: {
      onAuthStateChange: vi.fn((callback) => {
        queueMicrotask(() => callback("INITIAL_SESSION", session));
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      getSession: vi.fn(async () => ({ data: { session } })),
      signOut: vi.fn(),
    },
  },
}));

import { AuthProvider, useAuth } from "./useAuth";

function Probe() {
  const auth = useAuth();
  if (auth.loading) return <div>loading</div>;
  return <div>{auth.accessLookupFailed ? "erro de acesso" : `${auth.role}:${auth.companyId}`}</div>;
}

describe("AuthProvider access lookup", () => {
  it("retries a failed lookup on its own instead of showing the access error", async () => {
    render(<AuthProvider><Probe /></AuthProvider>);

    expect(await screen.findByText("student:00000000-0000-4000-8000-000000000002", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.queryByText("erro de acesso")).not.toBeInTheDocument();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rolesEq).toHaveBeenCalledTimes(1);
    expect(membershipQuery.limit).toHaveBeenCalledTimes(2);
  });
});
