import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RowboatHostPanel } from './RowboatHostPanel';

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