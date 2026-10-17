import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TopNavBar } from './TopNavBar';

describe('TopNavBar', () => {
  afterEach(cleanup);

  it('opens integrations from the profile menu', () => {
    const onOpenIntegrations = vi.fn();
    render(
      <TopNavBar
        activeTab="overview"
        onTabChange={vi.fn()}
        onOpenUpgradeModal={vi.fn()}
        onOpenIntegrations={onOpenIntegrations}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'User profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Integrations' }));

    expect(onOpenIntegrations).toHaveBeenCalledOnce();
  });
});
