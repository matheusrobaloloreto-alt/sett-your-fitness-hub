import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CompanyOnboarding from './CompanyOnboarding';

const state = vi.hoisted(() => ({ role: 'admin', enabled: true, save: vi.fn(), read: vi.fn(), fetch: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ companyId: 'company-a', role: state.role }) }));
vi.mock('@/contexts/MasterContext', () => ({ useMaster: () => ({ viewingCompany: { id: 'company-a' }, isViewingCompany: true }) }));
vi.mock('@/lib/companyAiConfig', () => ({ fetchCompanyAiConfigForEditing: (...args: unknown[]) => state.fetch(...args), saveCompanyAiConfig: (...args: unknown[]) => state.save(...args) }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => ({ select: (columns: string) => ({ eq: (key: string, company: string) => ({ maybeSingle: async () => { state.read(table, columns, key, company); return { data: { bnito_whatsapp_enabled: state.enabled }, error: null }; } }) }) }) } }));
vi.mock('@/lib/prescription/AssessmentProtocolEditor', () => ({ default: () => null }));
afterEach(cleanup);
beforeEach(() => {
  state.role = 'admin'; state.enabled = true; state.read.mockClear();
  state.fetch.mockReset().mockResolvedValue({ companyId: 'company-a', config: { assistant_name: 'Setty', bnito_whatsapp_enabled: true }, row: { id: 'row-a', updated_at: 'v1' } });
  state.save.mockReset().mockImplementation(async (_company: string, patch: { bnito_whatsapp_enabled?: boolean }) => { if (patch.bnito_whatsapp_enabled != null) state.enabled = patch.bnito_whatsapp_enabled; return { error: null, snapshot: { companyId: 'company-a', config: patch, row: { id: 'row-a', updated_at: 'v2' } } }; });
});
describe('company assistant WhatsApp toggle', () => {
  it('loads, labels and persists the exact dispatcher field for company admin', async () => {
    render(<CompanyOnboarding />);
    const toggle = await screen.findByRole('switch', { name: 'Assistente no WhatsApp' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    await waitFor(() => expect(state.save).toHaveBeenCalledWith('company-a', expect.objectContaining({ bnito_whatsapp_enabled: false }), expect.objectContaining({ companyId: 'company-a', row: { id: 'row-a', updated_at: 'v1' } })));
    expect(state.enabled).toBe(false);
    expect(state.fetch).toHaveBeenCalledWith('company-a');
  });
  it('exposes the switch to master in company context', async () => {
    state.role = 'master'; render(<CompanyOnboarding />);
    expect(await screen.findByRole('switch', { name: 'Assistente no WhatsApp' })).toBeEnabled();
  });
  it('does not expose or submit the flag for a trainer', async () => {
    state.role = 'trainer'; render(<CompanyOnboarding />);
    await screen.findByRole('button', { name: 'Salvar rascunho' });
    expect(screen.queryByRole('switch', { name: 'Assistente no WhatsApp' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
    await waitFor(() => expect(state.save).toHaveBeenCalled());
    expect(state.save.mock.calls[0][1]).not.toHaveProperty('bnito_whatsapp_enabled');
  });
});


it('blocks save when administrative loading fails', async () => {
  state.fetch.mockRejectedValue(new Error('offline'));
  render(<CompanyOnboarding />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Recarregue');
  expect(screen.getByRole('button', { name: 'Salvar rascunho' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
  expect(state.save).not.toHaveBeenCalled();
});
it('preserves the draft on conflict and requires explicit reload', async () => {
  state.save.mockResolvedValue({ error: 'Outra pessoa alterou. Seu rascunho foi mantido.' });
  render(<CompanyOnboarding />);
  const input = await screen.findByPlaceholderText('Ex: Setty');
  fireEvent.change(input, { target: { value: 'Meu rascunho' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('rascunho foi mantido');
  expect(input).toHaveValue('Meu rascunho');
  expect(screen.getByRole('button', { name: 'Salvar rascunho' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Descartar rascunho e recarregar' }));
  await waitFor(() => expect(screen.getByPlaceholderText('Ex: Setty')).toHaveValue('Setty'));
});
