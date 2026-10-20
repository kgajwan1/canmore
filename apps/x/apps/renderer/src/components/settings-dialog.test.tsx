import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsDialog } from './settings-dialog';

vi.hoisted(() => {
  Object.defineProperty(window, 'ipc', {
    configurable: true,
    value: { on: () => () => {} },
  });
});

vi.mock('@/hooks/use-models', () => ({
  useModels: () => ({ isRowboatConnected: true }),
}));
vi.mock('@/lib/analytics', () => ({
  settingsOpened: vi.fn(),
  settingsTabChanged: vi.fn(),
}));
vi.mock('@/components/settings/connected-accounts-settings', () => ({
  ConnectedAccountsSettings: () => <div>Primary account controls</div>,
}));

describe('Settings connections surface', () => {
  beforeEach(() => {
    document.documentElement.className = 'light';
    Object.defineProperty(window, 'ipc', {
      configurable: true,
      value: {
        on: vi.fn(() => () => {}),
        invoke: vi.fn(async (channel: string) => {
          if (channel === 'composio:is-configured') return { configured: true };
          if (channel === 'composio:list-connected') return { toolkits: [] };
          if (channel === 'composio:list-toolkits') return {
            items: [{
              slug: 'example', name: 'Example connector',
              meta: { description: 'Example connection', logo: '', tools_count: 1, triggers_count: 0 },
            }],
          };
          if (channel === 'composio:initiate-connection') return { success: true };
          throw new Error(`Unexpected IPC call: ${channel}`);
        }),
      },
    });
  });

  afterEach(() => {
    cleanup();
    document.documentElement.className = '';
  });

  it('uses an opaque dark dialog with light text without changing the app theme', async () => {
    const onOpenChange = vi.fn();
    render(<SettingsDialog open defaultTab="connections" onOpenChange={onOpenChange} />);

    expect(await screen.findByText('Example connector')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveClass('dark', 'bg-background', 'text-foreground');
    expect(document.documentElement).toHaveClass('light');
    expect(document.documentElement).not.toHaveClass('dark');

    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(window.ipc.invoke).toHaveBeenCalledWith(
      'composio:initiate-connection', { toolkitSlug: 'example' },
    ));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('loads shared semantic color definitions from both renderer stylesheets', () => {
    for (const entry of ['src/index.css', 'src/App.css']) {
      const css = readFileSync(resolve(entry), 'utf8');
      expect(css).toContain('@import "./styles/theme.css";');
    }
    const themeCss = readFileSync(resolve('src/styles/theme.css'), 'utf8');
    expect(themeCss).toContain('--color-background: var(--background);');
    expect(themeCss).toContain('--color-foreground: var(--foreground);');
    const darkTokens = themeCss.slice(themeCss.indexOf('.dark {'));
    expect(darkTokens).toContain('--background: #212121;');
    expect(darkTokens).toContain('--foreground: #ececec;');
  });
});
