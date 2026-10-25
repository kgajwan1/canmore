import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RowboatHostPanel } from './RowboatHostPanel';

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

const { sessionCallbacks } = vi.hoisted(() => ({
  sessionCallbacks: new Map<string | undefined, (sessionId: string) => void>(),
}));

vi.mock('./RowboatSupportAssistant', () => ({
  RowboatSupportAssistant: ({ context, sessionId, onSessionCreated }: {
    context: { screen: string; businessId?: string };
    sessionId: string | null;
    onSessionCreated: (sessionId: string) => void;
  }) => {
    const [draft, setDraft] = useState('');
    sessionCallbacks.set(context.businessId, onSessionCreated);
    return (
      <div>
        <div>Support chat for {context.screen}</div>
        <output aria-label="Support session">{sessionId ?? 'new session'}</output>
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
  beforeEach(() => sessionCallbacks.clear());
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