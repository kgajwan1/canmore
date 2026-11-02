import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RowboatHostPanel } from './RowboatHostPanel';
import type { SessionIndexEntry } from '@x/shared/src/sessions';
import { SUPPORT_HISTORY_KEY } from '../use-support-history';

vi.mock('@/components/email-view', () => ({
  EmailView: () => <button>Ask Mail</button>,
}));

vi.mock('@/components/settings-dialog', () => ({
  SettingsDialog: ({ defaultTab }: { defaultTab: string }) => (
    <div role="dialog" aria-label={`Settings ${defaultTab}`} />
  ),
}));

vi.mock('@/components/settings/connected-accounts-settings', () => ({
  ConnectedAccountsSettings: ({ dialogOpen }: { dialogOpen: boolean }) => (
    <div>{dialogOpen ? 'Provider status panel loaded' : 'Provider status panel inactive'}</div>
  ),
}));

const { sessionCallbacks, savedSessions } = vi.hoisted(() => ({
  sessionCallbacks: new Map<string | undefined, (sessionId: string) => void>(),
  savedSessions: new Map<string, SessionIndexEntry>(),
}));

vi.mock('@/lib/session-chat/feed', () => ({ subscribeSessionFeed: () => () => undefined }));

vi.mock('./RowboatSupportAssistant', () => ({
  RowboatSupportAssistant: ({ context, sessionId, onSessionCreated, mailAccountEmail, mailConnectionError, initialMessage }: {
    context: { screen: string; businessId?: string };
    initialMessage?: string;
    mailAccountEmail: string | null;
    mailConnectionError?: string;
    sessionId: string | null;
    onSessionCreated: (sessionId: string) => void;
  }) => {
    const [draft, setDraft] = useState('');
    sessionCallbacks.set(context.businessId, (id) => {
      savedSessions.set(id, { sessionId: id, title: id, createdAt: '2026-11-01T12:00:00Z', updatedAt: '2026-11-01T12:00:00Z', turnCount: 1, latestTurnStatus: 'completed' });
      onSessionCreated(id);
    });
    return (
      <div>
        <div>Support chat for {context.screen}</div>
        <output aria-label="Support session">{sessionId ?? 'new session'}</output>
        <output aria-label="Support mailbox">{mailAccountEmail ?? 'unavailable'}</output>
        <output aria-label="Support mail error">{mailConnectionError ?? ''}</output>
        <output aria-label="Suggested message">{initialMessage ?? ''}</output>
        <input aria-label="Support draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
      </div>
    );
  },
}));

async function openSupport(businessId?: string, screenName = 'inventory') {
  await act(async () => {
    window.dispatchEvent(new CustomEvent('rowboat:host-action', {
      detail: { action: 'support:open', context: { screen: screenName, businessId } },
    }));
  });
}

describe('RowboatHostPanel', () => {
  let accountEmail: string | null;
  beforeEach(() => {
    sessionCallbacks.clear();
    savedSessions.clear();
    localStorage.removeItem(SUPPORT_HISTORY_KEY);
    accountEmail = null;
    Object.defineProperty(window, 'ipc', { configurable: true, value: { invoke: vi.fn(async (channel: string) => {
      if (channel === 'oauth:getState') return { config: { google: { connected: true } } };
      if (channel === 'gmail:getConnectionStatus') return { connected: !!accountEmail, hasRequiredScope: true, missingScopes: [], email: accountEmail };
      if (channel === 'sessions:list') return { sessions: [...savedSessions.values()] };
      throw new Error(`Unexpected IPC call: ${channel}`);
    }) } });
  });
  afterEach(cleanup);

  it('opens the support panel with supplied context', async () => {
    render(<RowboatHostPanel />);
    await openSupport();

    expect(screen.getByRole('region', { name: 'Canmore Support' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Canmore Support' })).toBeInTheDocument();
    expect(screen.getByText('Support chat for inventory')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    expect(screen.queryByRole('region', { name: 'Canmore Support' })).not.toBeInTheDocument();
  });

  it('keeps the support panel interactive without blocking workspace navigation', async () => {
    const onInventoryClick = vi.fn();
    render(
      <>
        <button onClick={onInventoryClick}>Inventory</button>
        <RowboatHostPanel />
      </>,
    );
    await openSupport('business-a', 'overview');
    act(() => sessionCallbacks.get('business-a')?.('session-a'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Support draft' }), {
      target: { value: 'Help me configure inventory' },
    });

    const panel = screen.getByRole('region', { name: 'Canmore Support' });
    expect(panel.parentElement).toHaveClass('pointer-events-none');
    expect(panel).toHaveClass('pointer-events-auto');
    fireEvent.click(screen.getByRole('button', { name: 'Inventory' }));
    expect(onInventoryClick).toHaveBeenCalledOnce();
    expect(panel).toBeInTheDocument();
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-a');
    expect(screen.getByRole('textbox', { name: 'Support draft' })).toHaveValue('Help me configure inventory');
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    expect(screen.queryByRole('region', { name: 'Canmore Support' })).not.toBeInTheDocument();
  });

  it('keeps a separate support session for each business and resumes it on return', async () => {
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    act(() => sessionCallbacks.get('business-a')?.('session-a'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Support draft' }), { target: { value: 'Business A question' } });
    await openSupport('business-a', 'overview');
    expect(screen.getByRole('textbox', { name: 'Support draft' })).toHaveValue('Business A question');

    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    await openSupport('business-b');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    act(() => sessionCallbacks.get('business-b')?.('session-b'));
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-b');
    fireEvent.change(screen.getByRole('textbox', { name: 'Support draft' }), { target: { value: 'Business B question' } });

    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-a');
    expect(screen.getByRole('textbox', { name: 'Support draft' })).toHaveValue('');
    await openSupport('business-b');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-b');
  });

  it('isolates support conversations by Gmail account as well as business', async () => {
    accountEmail = 'first@example.com';
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    expect(screen.getByLabelText('Support mailbox')).toHaveTextContent(accountEmail);
    act(() => sessionCallbacks.get('business-a')?.('first-session'));
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    accountEmail = 'second@example.com';
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    const finishSecondSession = sessionCallbacks.get('business-a');
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    accountEmail = 'FIRST@example.com';
    await openSupport('business-a');
    act(() => finishSecondSession?.('second-session'));
    expect(screen.getByLabelText('Support session')).toHaveTextContent('first-session');
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    accountEmail = 'second@example.com';
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('second-session');
    await openSupport('business-b');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
  });

  it('falls back to business-only support when Gmail cannot be checked', async () => {
    vi.mocked(window.ipc.invoke).mockImplementation(async (channel) => {
      if (channel === 'sessions:list') return { sessions: [] };
      throw new Error('Gmail unavailable');
    });
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    expect(screen.getByLabelText('Support mailbox')).toHaveTextContent('unavailable');
    expect(screen.getByLabelText('Support mail error')).toHaveTextContent('Gmail unavailable');
    expect(screen.getByText('Support chat for inventory')).toBeInTheDocument();
  });

  it('does not show a previous mailbox conversation after Gmail disconnects', async () => {
    accountEmail = 'first@example.com';
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    act(() => sessionCallbacks.get('business-a')?.('mail-session'));
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    accountEmail = null;
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    expect(screen.getByLabelText('Support mailbox')).toHaveTextContent('unavailable');
  });

  it('associates a late session creation with its original business', async () => {
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    const finishCreatingSessionA = sessionCallbacks.get('business-a');
    await openSupport('business-b');
    act(() => finishCreatingSessionA?.('session-a'));
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-a');
  });

  it('does not reuse a business session for support without business context', async () => {
    render(<RowboatHostPanel />);
    await openSupport('business-a');
    act(() => sessionCallbacks.get('business-a')?.('session-a'));
    await openSupport();
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    act(() => sessionCallbacks.get(undefined)?.('unscoped-session'));
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('session-a');
  });

  it('restores the selected conversation after remounting and allows new chats and resuming older ones', async () => {
    const first = render(<RowboatHostPanel />);
    await openSupport('business-a');
    act(() => sessionCallbacks.get('business-a')?.('first-chat'));
    first.unmount();

    render(<RowboatHostPanel />);
    await openSupport('business-a');
    expect(screen.getByLabelText('Support session')).toHaveTextContent('first-chat');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(screen.getByLabelText('Support session')).toHaveTextContent('new session');
    act(() => sessionCallbacks.get('business-a')?.('second-chat'));
    fireEvent.click(screen.getByRole('button', { name: /Chats \(2\)/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search chats' }), { target: { value: 'first-chat' } });
    expect(screen.queryByRole('button', { name: /^second-chat/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^first-chat/ }));
    expect(screen.getByLabelText('Support session')).toHaveTextContent('first-chat');
  });

  it('does not replay an external support message when starting or selecting another chat', async () => {
    render(<RowboatHostPanel />);
    await act(async () => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: { action: 'support:send', message: 'Help with stock', context: { screen: 'inventory', businessId: 'business-a' } },
      }));
    });
    act(() => sessionCallbacks.get('business-a')?.('first-chat'));
    expect(screen.getByLabelText('Suggested message')).toHaveTextContent('Help with stock');
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    act(() => sessionCallbacks.get('business-a')?.('second-chat'));
    expect(screen.getByLabelText('Suggested message')).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: /Chats \(2\)/ }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Canmore Support/ })[0]);
    expect(screen.getByLabelText('Suggested message')).toBeEmptyDOMElement();
  });

  it('opens Rowboat connection and MCP settings from the integrations hub', async () => {
    const openConnections = vi.fn().mockImplementation(async () => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: { action: 'integrations:openConnections' },
      }));
    });
    const openMcp = vi.fn();
    Object.defineProperty(window, 'rowboat', {
      configurable: true,
      value: { integrations: { openConnections, openMcp } },
    });
    render(<RowboatHostPanel />);

    act(() => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: { action: 'integrations:open' },
      }));
    });

    fireEvent.click(screen.getByRole('button', { name: /connected accounts/i }));
    expect(openConnections).toHaveBeenCalledOnce();
    expect(await screen.findByRole('region', { name: 'Connected account status and controls' })).toBeInTheDocument();
    expect(screen.getByText('Provider status panel loaded')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: { action: 'integrations:openMcp' },
      }));
    });
    expect(await screen.findByRole('dialog', { name: 'Settings mcp' })).toBeInTheDocument();
  });

  it('opens the actual email surface from integrations', async () => {
    const openEmail = vi.fn(async () => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', { detail: { action: 'sources:openEmail' } }));
    });
    Object.defineProperty(window, 'rowboat', { configurable: true, value: { sources: { openEmail } } });
    render(<RowboatHostPanel />);
    act(() => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', { detail: { action: 'integrations:open' } }));
    });
    fireEvent.click(screen.getByRole('button', { name: /^Email/ }));
    expect(openEmail).toHaveBeenCalledOnce();
    expect(await screen.findByRole('button', { name: 'Ask Mail' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Email Source' })).toHaveClass('max-w-6xl');
  });

  it('shows unavailable capability errors instead of silently opening a panel', () => {
    render(<RowboatHostPanel />);

    act(() => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: {
          action: 'integrations:open',
          error: { code: 'temporarily-unavailable', message: 'Integrations are unavailable.' },
        },
      }));
    });

    expect(screen.getByText('Integrations are unavailable.')).toBeInTheDocument();
  });
});