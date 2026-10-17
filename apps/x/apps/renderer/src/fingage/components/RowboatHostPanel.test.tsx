import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowboatHostPanel } from './RowboatHostPanel';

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

describe('RowboatHostPanel', () => {
  afterEach(cleanup);

  it('opens the support panel with supplied context', () => {
    render(<RowboatHostPanel />);

    act(() => {
      window.dispatchEvent(new CustomEvent('rowboat:host-action', {
        detail: { action: 'support:open', context: { screen: 'inventory' } },
      }));
    });

    expect(screen.getByRole('region', { name: 'Rowboat Support' })).toBeInTheDocument();
    expect(screen.getByText('inventory')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close Rowboat panel' }));
    expect(screen.queryByRole('region', { name: 'Rowboat Support' })).not.toBeInTheDocument();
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