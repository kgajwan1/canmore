import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/contexts/theme-context';
import { INITIAL_BUSINESS_PROFILE } from '../../data/initialData';
import { ProfileSettingsScreen } from './ProfileSettingsScreen';

function renderSettings() {
  return render(
    <ThemeProvider defaultTheme="light">
      <ProfileSettingsScreen
        profile={INITIAL_BUSINESS_PROFILE}
        onOpenUpgradeModal={vi.fn()}
        onSaveProfile={vi.fn()}
      />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProfileSettingsScreen appearance', () => {
  it('persists the dark mode preference and applies the dark theme', async () => {
    renderSettings();

    fireEvent.click(screen.getByRole('switch', { name: 'Dark mode' }));

    await waitFor(() => {
      expect(localStorage.getItem('rowboat-theme')).toBe('dark');
      expect(document.documentElement).toHaveClass('dark');
    });
  });
});
