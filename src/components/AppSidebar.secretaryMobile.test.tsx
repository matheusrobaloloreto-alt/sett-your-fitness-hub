import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AppSidebar } from './AppSidebar';
import { SECRETARY_CHAT_AUTO_OPEN_KEY } from '@/lib/secretaryMobile';

const state = vi.hoisted(() => ({ actualRole: 'secretary' as string, available: true, openChatPanel: vi.fn(() => true) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ role: 'trainer', actualRole: state.actualRole, companyId: 'company', user: { id: 'test' }, signOut: vi.fn() }) }));
vi.mock('@/hooks/useCompanyFeatures', () => ({ useCompanyFeatures: () => ({ hasDashboard: true, hasStudents: true, hasAgenda: true, hasFinancial: true, hasWhatsApp: true }) }));
vi.mock('@/hooks/useRolePermissions', () => ({ useRolePermissions: () => ({ canAccess: () => true }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ settings: {} }) }));
vi.mock('@/contexts/MasterContext', () => ({ useMaster: () => ({ isViewingCompany: false, viewingCompany: null, exitCompanyView: vi.fn() }) }));
vi.mock('@/components/WhatsAppChatPanelContext', () => ({
  useWhatsAppChatPanel: () => ({ isAvailable: state.available, openChatPanel: state.openChatPanel, closeChatPanel: vi.fn(), isChatPanelOpen: false }),
}));
vi.mock('@/components/Logo', () => ({ Logo: () => <span>SETT</span> }));

beforeEach(() => {
  state.actualRole = 'secretary'; state.available = true; state.openChatPanel = vi.fn(() => true);
  sessionStorage.clear();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
});
afterEach(() => { cleanup(); delete document.documentElement.dataset.settComfort; });

function shell(path = '/trainer') {
  render(<MemoryRouter initialEntries={[path]}><SidebarProvider><AppSidebar linen /></SidebarProvider></MemoryRouter>);
  return screen.getByRole('navigation', { name: 'Navegação rápida' });
}
const labels = (nav: HTMLElement) => Array.from(nav.querySelectorAll('a, button')).map(el => el.textContent?.trim());

describe('secretary phone shell', () => {
  it('shows Conversas, Atendimento, Alunos, Interessados and Menu, with the + button', async () => {
    const nav = shell();
    await waitFor(() => expect(labels(nav)).toEqual(['Conversas', 'Atendimento', 'Alunos', 'Interessados', 'Menu']));
    expect(screen.getByRole('button', { name: 'Ações rápidas' })).toBeInTheDocument();
    expect(document.documentElement.dataset.settComfort).toBe('secretary');
  });

  it('opens the conversations once per session on the dashboard', async () => {
    shell();
    await waitFor(() => expect(state.openChatPanel).toHaveBeenCalledWith({ listFilter: 'all' }));
    expect(sessionStorage.getItem(`${SECRETARY_CHAT_AUTO_OPEN_KEY}:test`)).toBe('1');
    cleanup();
    state.openChatPanel.mockClear();
    shell();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ações rápidas' })).toBeInTheDocument());
    expect(state.openChatPanel).not.toHaveBeenCalled();
  });

  it('Atendimento opens the unread list', async () => {
    sessionStorage.setItem(`${SECRETARY_CHAT_AUTO_OPEN_KEY}:test`, '1');
    shell('/trainer/students');
    fireEvent.click(await screen.findByRole('button', { name: /Atendimento/ }));
    expect(state.openChatPanel).toHaveBeenCalledWith({ listFilter: 'unread' });
  });

  it('does not open by itself later when she arrived through another page', async () => {
    shell('/trainer/students');
    await waitFor(() => expect(sessionStorage.getItem(`${SECRETARY_CHAT_AUTO_OPEN_KEY}:test`)).toBe('1'));
    cleanup();
    shell('/trainer');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ações rápidas' })).toBeInTheDocument());
    expect(state.openChatPanel).not.toHaveBeenCalled();
  });

  it('keeps the usual dock for a trainer', async () => {
    state.actualRole = 'trainer';
    const nav = shell();
    await waitFor(() => expect(labels(nav)).toEqual(['Painel', 'Alunos', 'Menu', 'Conversas', 'Agenda']));
    expect(screen.queryByRole('button', { name: 'Ações rápidas' })).not.toBeInTheDocument();
    expect(state.openChatPanel).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.settComfort).toBeUndefined();
  });
});
