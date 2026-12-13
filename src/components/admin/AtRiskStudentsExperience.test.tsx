import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ pain: false, expired: false, renewed: false, open: vi.fn(), plans: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ companyId: 'company-a', role: 'admin' }) }));
vi.mock('@/contexts/MasterContext', () => ({ useMaster: () => ({ isViewingCompany: false }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/components/AthleticClubStar', () => ({ AthleticClubStar: () => null }));
vi.mock('@/lib/studentChat', () => ({ openStudentChat: mocks.open, createPlansLink: mocks.plans }));
vi.mock('@/hooks/useCompanyExperiencePolicy', async () => {
  const { DEFAULT_COMPANY_PRODUCT_SETTINGS } = await import('../../../supabase/functions/_shared/company-product-settings');
  return { useCompanyExperiencePolicy: () => ({ policy: DEFAULT_COMPANY_PRODUCT_SETTINGS.experience, error: null }) };
});
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => {
    const days = (count: number) => new Date(Date.now() + count * 86400000).toISOString();
    const data = () => ({
      students: [{ id: 'student-a', full_name: 'Synthetic Student', status: 'active' }],
      payments: [], workout_sessions: [{ student_id: 'student-a', completed_at: days(-1) }],
      whatsapp_chats: [{ id: 'chat-a', student_id: 'student-a' }],
      training_cycles: [{ id: 'cycle-a', enrollment_id: 'enrollment-a', student_id: 'student-a', company_id: 'company-a', cycle_number: 1, start_date: days(-36).slice(0, 10), end_date: days(5).slice(0, 10), status: 'active' }],
      enrollments: mocks.expired ? [
        { id: 'enrollment-old', student_id: 'student-a', company_id: 'company-a', status: 'awaiting_renewal', start_date: days(-100).slice(0, 10), end_date: days(-40).slice(0, 10), created_at: days(-100), plans: { duration_days: 60, cycle_duration_days: 42 } },
        ...(mocks.renewed ? [{ id: 'enrollment-next', student_id: 'student-a', company_id: 'company-a', status: 'awaiting_training', start_date: days(5).slice(0, 10), end_date: days(47).slice(0, 10), created_at: days(-1), plans: { duration_days: 42, cycle_duration_days: 42 } }] : []),
      ] : [{ id: 'enrollment-a', student_id: 'student-a', company_id: 'company-a', status: 'active', start_date: days(-36).slice(0, 10), end_date: days(5).slice(0, 10), plans: { duration_days: 42, cycle_duration_days: 42 } }],
      workouts: [{ cycle_id: 'cycle-a', exercises: [{ name: 'Synthetic exercise' }] }],
      student_body_limitations: mocks.pain ? [{ student_id: 'student-a', region: 'Synthetic', severity: 'moderada' }] : [],
      functional_assessments: [],
    } as Record<string, unknown[]>)[table] ?? [];
    const query = { select: () => query, neq: () => query, eq: () => query, in: () => query, not: () => query, order: () => query,
      then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data: data(), error: null }).then(resolve) };
    return query;
  },
} }));
import { AtRiskStudents } from './AtRiskStudents';
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-03T15:00:00Z')); mocks.pain = false; mocks.expired = false; mocks.renewed = false; mocks.open.mockReset().mockResolvedValue(undefined); mocks.plans.mockReset().mockResolvedValue('https://example.invalid/payment'); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('passes the company renewal event and canonical values to the draft helper', async () => {
  render(<AtRiskStudents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir conversa interna com Synthetic Student' }));
  await waitFor(() => expect(mocks.open).toHaveBeenCalled());
  expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({
    companyId: 'company-a', messageEvent: 'renewal_due', studentId: 'student-a',
    messageValues: { nome: 'Synthetic Student', primeiro_nome: 'Synthetic', link: 'https://example.invalid/payment', prazo: '5' },
  }));
});
it('preserves the clinical pain draft instead of replacing it with a renewal event', async () => {
  mocks.pain = true;
  render(<AtRiskStudents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Abrir conversa interna com Synthetic Student' }));
  await waitFor(() => expect(mocks.open).toHaveBeenCalled());
  expect(mocks.open.mock.calls[0][0].messageEvent).toBeUndefined();
  expect(mocks.open.mock.calls[0][0].message).toContain('dor');
  expect(mocks.plans).not.toHaveBeenCalled();
});
it('shows an expired contract as an overdue renewal and drafts with that enrollment', async () => {
  mocks.expired = true;
  render(<AtRiskStudents />);
  expect(await screen.findByText('Renovação')).toBeInTheDocument();
  expect(screen.getByText(/Contrato vencido há 40 dias/)).toBeInTheDocument();
  expect(screen.queryByText(/Sem matrícula vigente|Sem treino ativo/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Abrir conversa interna com Synthetic Student' }));
  await waitFor(() => expect(mocks.open).toHaveBeenCalled());
  expect(mocks.plans).toHaveBeenCalledWith('student-a', { enrollmentId: 'enrollment-old' });
  expect(mocks.open.mock.calls[0][0]).toMatchObject({ messageEvent: 'renewal_overdue', messageValues: { prazo: '-40' } });
  expect(mocks.open.mock.calls[0][0].message).toContain('Seu plano venceu');
});
it('does not ask to renew when a future contract already exists', async () => {
  mocks.expired = true; mocks.renewed = true;
  render(<AtRiskStudents />);
  expect(await screen.findByText('Aguardando prescrição')).toBeInTheDocument();
  expect(screen.queryByText(/Contrato vencido/)).not.toBeInTheDocument();
});
