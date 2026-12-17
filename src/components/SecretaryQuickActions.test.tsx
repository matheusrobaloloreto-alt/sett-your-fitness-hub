import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { SecretaryQuickActions } from './SecretaryQuickActions';

const mocks = vi.hoisted(() => ({
  openChatPanel: vi.fn(() => true),
  createPlansLink: vi.fn(async () => 'https://app.example/pagar/tok'),
  openStudentChat: vi.fn(async () => undefined),
  query: { ilike: vi.fn(), eq: vi.fn() },
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ companyId: 'company-1' }) }));
vi.mock('@/components/WhatsAppChatPanelContext', () => ({ useWhatsAppChatPanel: () => ({ isAvailable: true, openChatPanel: mocks.openChatPanel }) }));
vi.mock('@/lib/studentChat', () => ({ createPlansLink: mocks.createPlansLink, openStudentChat: mocks.openStudentChat }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = (...args: unknown[]) => { mocks.query.eq(...args); return chain; };
  chain.ilike = (...args: unknown[]) => { mocks.query.ilike(...args); return chain; };
  chain.order = () => chain;
  chain.limit = async () => ({ data: [{ id: 'stu-1', full_name: 'Ana Paula Souza', whatsapp: '11999990000', phone: null }], error: null });
  return { supabase: { from: () => chain } };
});

beforeEach(() => { vi.clearAllMocks(); Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } }); });
afterEach(cleanup);

function renderActions() {
  render(<MemoryRouter><SecretaryQuickActions canPaymentLink canRegistration /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Ações rápidas' }));
}

describe('SecretaryQuickActions', () => {
  it('lists the three actions', () => {
    renderActions();
    for (const name of [/Link de pagamento/, /Novo interessado/, /Mensagem rápida/]) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('creates and copies a payment link, then drafts the WhatsApp message for review', async () => {
    renderActions();
    fireEvent.click(screen.getByRole('button', { name: /Link de pagamento/ }));
    fireEvent.change(screen.getByLabelText('Nome do aluno'), { target: { value: 'ana_%' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Ana Paula Souza' }));
    expect(mocks.query.eq).toHaveBeenCalledWith('company_id', 'company-1');
    expect(mocks.query.ilike).toHaveBeenCalledWith('full_name', '%ana\\_\\%%');
    await screen.findByText('https://app.example/pagar/tok');
    expect(mocks.createPlansLink).toHaveBeenCalledWith('stu-1');
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://app.example/pagar/tok');
    fireEvent.click(screen.getByRole('button', { name: /Enviar pelo WhatsApp/ }));
    await waitFor(() => expect(mocks.openStudentChat).toHaveBeenCalledWith(expect.objectContaining({
      studentId: 'stu-1', companyId: 'company-1', routePrefix: 'trainer', phone: '11999990000',
      message: 'Oi, Ana! Segue o link para o pagamento do seu plano: https://app.example/pagar/tok',
    })));
  });

  it('quick message opens the conversations', () => {
    renderActions();
    fireEvent.click(screen.getByRole('button', { name: /Mensagem rápida/ }));
    expect(mocks.openChatPanel).toHaveBeenCalledWith({ listFilter: 'all' });
  });
});
