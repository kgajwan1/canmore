import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/contexts/theme-context';
import { TopNavBar } from './TopNavBar';

describe('TopNavBar', () => {
  afterEach(cleanup);

  it('opens integrations from the profile menu', () => {
    const onOpenIntegrations = vi.fn();
    render(
      <ThemeProvider defaultTheme="light">
        <TopNavBar
          activeTab="overview"
          onTabChange={vi.fn()}
          onOpenUpgradeModal={vi.fn()}
          onOpenIntegrations={onOpenIntegrations}
          onOpenSupport={vi.fn()}
        />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'User profile' }));
    fireEvent.click(screen.getByRole('button', { name: 'Integrations' }));

    expect(onOpenIntegrations).toHaveBeenCalledOnce();
  });

  it('exposes a persistent support action in the main navigation', () => {
    const onOpenSupport = vi.fn();
    render(
      <ThemeProvider defaultTheme="light">
        <TopNavBar
          activeTab="overview"
          onTabChange={vi.fn()}
          onOpenUpgradeModal={vi.fn()}
          onOpenIntegrations={vi.fn()}
          onOpenSupport={onOpenSupport}
        />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ask FinGage Support' }));
    expect(onOpenSupport).toHaveBeenCalledOnce();
  });
});
