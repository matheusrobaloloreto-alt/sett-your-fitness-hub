import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { canRoleUseModule } from "@/lib/rolePermissionPolicy";

const { session } = vi.hoisted(() => ({
  session: { access_token: "token-s", user: { id: "00000000-0000-4000-8000-0000000000a1" } },
}));

const membership: Record<string, unknown> = {};
membership.select = vi.fn(() => membership);
membership.eq = vi.fn(() => membership);
membership.limit = vi.fn(async () => ({ data: [{ company_id: "10000000-0000-4000-8000-0000000000a1" }], error: null }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: "secretary", error: null })),
    from: vi.fn(() => membership),
    auth: {
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      getSession: vi.fn(async () => ({ data: { session } })),
      signOut: vi.fn(),
    },
  },
}));

import { AuthProvider, useAuth } from "./useAuth";
import { operationalRole } from "@/lib/staffRole";

function Probe() {
  const { role, actualRole, loading } = useAuth();
  return <p>{loading ? "loading" : `${role}/${actualRole}`}</p>;
}

describe("papel secretária", () => {
  it("opera como treinador e preserva o papel real", async () => {
    render(<AuthProvider><Probe /></AuthProvider>);
    await waitFor(() => expect(screen.getByText("trainer/secretary")).toBeTruthy());
  });

  it("só a secretária é mapeada para treinador", () => {
    expect(operationalRole("secretary")).toBe("trainer");
    expect(operationalRole("coordinator")).toBe("coordinator");
    expect(operationalRole(null)).toBeNull();
  });

  it("não libera o financeiro, como o treinador", () => {
    expect(canRoleUseModule("secretary", "financial")).toBe(false);
    expect(canRoleUseModule("secretary", "whatsapp")).toBe(true);
  });
});
