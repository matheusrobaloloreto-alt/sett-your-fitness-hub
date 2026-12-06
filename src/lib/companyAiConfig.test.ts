import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  directMaybeSingle: vi.fn(),
  identityMaybeSingle: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({ maybeSingle: mocks.directMaybeSingle })),
      })),
    })),
    rpc: mocks.rpc,
  },
}));

import { DEFAULT_AI_CONFIG, fetchCompanyAiConfig, fetchCompanyAiConfigForEditing, saveCompanyAiConfig } from "@/lib/companyAiConfig";

describe("fetchCompanyAiConfig", () => {
  beforeEach(() => {
    mocks.directMaybeSingle.mockReset();
    mocks.identityMaybeSingle.mockReset();
    mocks.rpc.mockReset();
    mocks.rpc.mockReturnValue({ maybeSingle: mocks.identityMaybeSingle });
  });

  it("mantém a configuração completa para colaboradores autorizados", async () => {
    mocks.directMaybeSingle.mockResolvedValue({
      data: { assistant_name: "Atlas", consultancy_name: "Academia Atlas", tone: "direto" },
      error: null,
    });

    const config = await fetchCompanyAiConfig("company-id");

    expect(config.assistant_name).toBe("Atlas");
    expect(config.consultancy_name).toBe("Academia Atlas");
    expect(config.tone).toBe("direto");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("usa a identidade pública da empresa quando o aluno não pode ler a configuração completa", async () => {
    mocks.directMaybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.identityMaybeSingle.mockResolvedValue({
      data: { assistant_name: "BNITO", consultancy_name: "BN Performance Training" },
      error: null,
    });

    const config = await fetchCompanyAiConfig("bn-company-id");

    expect(mocks.rpc).toHaveBeenCalledWith("get_company_ai_identity", { _company_id: "bn-company-id" });
    expect(config.assistant_name).toBe("BNITO");
    expect(config.consultancy_name).toBe("BN Performance Training");
    expect(config.methodology).toBeNull();
  });

  it('preserves the public identity fallback even when the full read is denied', async () => {
    mocks.directMaybeSingle.mockResolvedValue({ data: null, error: { code: '42501' } });
    mocks.identityMaybeSingle.mockResolvedValue({ data: { assistant_name: 'Public name' }, error: null });
    expect((await fetchCompanyAiConfig('company-a')).assistant_name).toBe('Public name');
  });

  it("preserva Setty como fallback somente quando a empresa não tem identidade configurada", async () => {
    mocks.directMaybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.identityMaybeSingle.mockResolvedValue({ data: null, error: null });

    await expect(fetchCompanyAiConfig("new-company-id")).resolves.toEqual(DEFAULT_AI_CONFIG);
  });
});


describe('administrative config safety', () => {
  it('rejects a failed administrative read instead of returning public defaults', async () => {
    mocks.directMaybeSingle.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await expect(fetchCompanyAiConfigForEditing('company-a')).rejects.toThrow();
  });
  it('requires the snapshot read by the editor before saving', async () => {
    const result = await saveCompanyAiConfig('company-a', { tone: 'stale' });
    expect(result.error).toBeTruthy();
  });
});

// Model the PostgREST atomic predicates, including a concurrent writer and creator.
import { supabase } from '@/integrations/supabase/client';
describe('snapshot compare and swap', () => {
  const original = { ...DEFAULT_AI_CONFIG, id: 'row-a', updated_at: 'v1', bnito_whatsapp_enabled: false };
  let persisted: typeof original | null;
  let writeError: { code: string } | null;
  beforeEach(() => {
    persisted = { ...original };
    writeError = null;
    vi.mocked(supabase.from).mockImplementation(() => {
      let patch: Record<string, unknown> | undefined;
      let inserting = false;
      const filters: Array<[string, unknown]> = [];
      const chain = {
        select: () => chain,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return chain; },
        update: (value: Record<string, unknown>) => { patch = value; return chain; },
        insert: (value: Record<string, unknown>) => { patch = value; inserting = true; return chain; },
        maybeSingle: async () => {
          if (!patch) return { data: persisted && { ...persisted }, error: writeError };
          if (writeError) return { data: null, error: writeError };
          if (inserting && persisted) return { data: null, error: { code: '23505' } };
          if (!inserting && (!persisted || filters.some(([key, value]) => key !== 'company_id' && persisted?.[key as keyof typeof persisted] !== value))) return { data: null, error: null };
          persisted = { ...(persisted || original), ...patch, updated_at: 'v2' };
          return { data: { ...persisted }, error: null };
        },
      };
      return chain as never;
    });
  });
  it('does not overwrite the flag saved by another editor with a stale persona form', async () => {
    const a = await fetchCompanyAiConfigForEditing('company-a');
    const b = await fetchCompanyAiConfigForEditing('company-a');
    expect((await saveCompanyAiConfig('company-a', { bnito_whatsapp_enabled: true }, a)).error).toBeNull();
    expect((await saveCompanyAiConfig('company-a', { tone: 'stale', bnito_whatsapp_enabled: false }, b)).error).toMatch(/Outra pessoa/);
    expect(persisted?.bnito_whatsapp_enabled).toBe(true);
    expect(persisted?.tone).toBeNull();
  });
  it('returns the confirmed revision for subsequent saves and refuses foreign snapshots', async () => {
    const snapshot = await fetchCompanyAiConfigForEditing('company-a');
    const result = await saveCompanyAiConfig('company-a', { tone: 'direto' }, snapshot);
    expect(result.snapshot?.row?.updated_at).toBe('v2');
    expect((await saveCompanyAiConfig('company-b', { tone: 'foreign' }, snapshot)).error).toBeTruthy();
    expect(persisted?.tone).toBe('direto');
  });
  it('never upserts over a concurrently created initial configuration', async () => {
    persisted = null;
    const snapshot = await fetchCompanyAiConfigForEditing('company-a');
    persisted = { ...original, tone: 'created by another editor' };
    expect((await saveCompanyAiConfig('company-a', { tone: 'stale' }, snapshot)).error).toMatch(/Outra pessoa/);
    expect(persisted.tone).toBe('created by another editor');
  });
  it('creates only a confirmed absent row and fails closed on read and write errors', async () => {
    persisted = null;
    const absent = await fetchCompanyAiConfigForEditing('company-a');
    expect((await saveCompanyAiConfig('company-a', { tone: 'new' }, absent)).error).toBeNull();
    writeError = { code: '42501' };
    await expect(fetchCompanyAiConfigForEditing('company-a')).rejects.toThrow(/carregar/);
    expect((await saveCompanyAiConfig('company-a', { tone: 'denied' }, absent)).error).toBeTruthy();
    expect(persisted?.tone).toBe('new');
  });
});
