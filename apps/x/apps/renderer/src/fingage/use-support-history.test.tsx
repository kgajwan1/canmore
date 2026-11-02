import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionBusEvent, SessionIndexEntry } from '@x/shared/src/sessions';
import { SUPPORT_CHAT_TITLE, SUPPORT_HISTORY_KEY, useSupportHistory } from './use-support-history';

const { listeners } = vi.hoisted(() => ({ listeners: new Set<(event: SessionBusEvent) => void>() }));
vi.mock('@/lib/session-chat/feed', () => ({
  subscribeSessionFeed: (listener: (event: SessionBusEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
}));

const scopeA = JSON.stringify(['business-a', 'first@example.com']);
const scopeB = JSON.stringify(['business-b', null]);
function entry(sessionId: string, title = SUPPORT_CHAT_TITLE, updatedAt = '2026-11-01T12:00:00Z'): SessionIndexEntry {
  return { sessionId, title, createdAt: updatedAt, updatedAt, turnCount: 1, latestTurnStatus: 'completed' };
}
function save(scope: string, sessionIds: string[], activeSessionId = sessionIds[0] ?? null) {
  localStorage.setItem(SUPPORT_HISTORY_KEY, JSON.stringify([{ scope, sessionIds, activeSessionId }]));
}
function emit(event: SessionBusEvent) {
  act(() => { for (const listener of listeners) listener(event); });
}

describe('useSupportHistory', () => {
  let backend: Map<string, SessionIndexEntry>;
  let invoke: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    listeners.clear();
    localStorage.removeItem(SUPPORT_HISTORY_KEY);
    backend = new Map([['a', entry('a', 'Stock question')], ['b', entry('b', 'Invoice question')]]);
    invoke = vi.fn(async (channel: string, args?: { sessionId?: string; title?: string }) => {
      if (channel === 'sessions:list') return { sessions: [...backend.values()] };
      if (channel === 'sessions:setTitle') {
        const current = backend.get(args!.sessionId!)!;
        backend.set(current.sessionId, { ...current, title: args!.title });
        return { success: true };
      }
      if (channel === 'sessions:delete') { backend.delete(args!.sessionId!); return { success: true }; }
      throw new Error(`Unexpected IPC: ${channel}`);
    });
    Object.defineProperty(window, 'ipc', { configurable: true, value: { invoke } });
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('persists conversation IDs and the selected chat, keeping content in the session backend', async () => {
    const first = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    act(() => first.result.current.remember('a'));
    act(() => first.result.current.remember('b'));
    act(() => first.result.current.select('a'));
    expect(first.result.current.sessions.map((session) => session.sessionId)).toEqual(['b', 'a']);
    expect(localStorage.getItem(SUPPORT_HISTORY_KEY)).not.toContain('Stock question');
    first.unmount();

    const restored = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(restored.result.current.loading).toBe(false));
    expect(restored.result.current.sessionId).toBe('a');
    expect(restored.result.current.sessions.map((session) => session.title)).toContain('Stock question');
    act(() => restored.result.current.select(null));
    expect(restored.result.current.sessionId).toBeNull();
    expect(restored.result.current.sessions).toHaveLength(2);
  });

  it('isolates businesses, mailboxes, and late creation callbacks', async () => {
    const hook = renderHook(({ scope }) => useSupportHistory(scope), { initialProps: { scope: scopeA } });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    const rememberA = hook.result.current.remember;
    hook.rerender({ scope: scopeB });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => rememberA('a'));
    expect(hook.result.current.sessionId).toBeNull();
    act(() => hook.result.current.remember('b'));
    hook.rerender({ scope: scopeA });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.sessionId).toBe('a');
    expect(hook.result.current.sessions.map((session) => session.sessionId)).toEqual(['a']);
    act(() => hook.result.current.select('b'));
    expect(hook.result.current.sessionId).toBe('a');
  });

  it('does not replace a newer selection when a new-chat creation finishes late', async () => {
    save(scopeA, ['a']);
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.select(null));
    const finishCreating = hook.result.current.remember;
    act(() => hook.result.current.select('a'));
    act(() => finishCreating('b'));
    expect(hook.result.current.sessionId).toBe('a');
    expect(hook.result.current.sessions).toHaveLength(2);
  });

  it('does not list sessions before connections have been checked', () => {
    const hook = renderHook(() => useSupportHistory(null));
    expect(hook.result.current.sessions).toEqual([]);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('removes missing IDs on restore without changing another scope', async () => {
    localStorage.setItem(SUPPORT_HISTORY_KEY, JSON.stringify([
      { scope: scopeA, sessionIds: ['missing', 'a'], activeSessionId: 'missing' },
      { scope: scopeB, sessionIds: ['b'], activeSessionId: 'b' },
    ]));
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.sessionId).toBe('a');
    expect(hook.result.current.sessions).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(SUPPORT_HISTORY_KEY)!)[1].activeSessionId).toBe('b');
  });

  it('reports loading errors and retries without creating another conversation or losing the registry', async () => {
    save(scopeA, ['a']);
    invoke.mockRejectedValueOnce(new Error('Session service unavailable'));
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.error).toBe('Session service unavailable'));
    expect(hook.result.current.sessionId).toBe('a');
    act(() => hook.result.current.retry());
    await waitFor(() => expect(hook.result.current.error).toBeNull());
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.sessionId).toBe('a');
    expect(invoke.mock.calls.every(([channel]) => channel === 'sessions:list')).toBe(true);
  });

  it('waits for a fresh listing when reopening the same scope', async () => {
    save(scopeA, ['a']);
    const hook = renderHook(({ scope }: { scope: string | null }) => useSupportHistory(scope), { initialProps: { scope: scopeA as string | null } });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    hook.rerender({ scope: null });
    let finish!: (value: { sessions: SessionIndexEntry[] }) => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    hook.rerender({ scope: scopeA });
    expect(hook.result.current.loading).toBe(true);
    await act(async () => finish({ sessions: [] }));
    expect(hook.result.current.loading).toBe(false);
    expect(hook.result.current.sessionId).toBeNull();
  });

  it('surfaces unreadable or unavailable local history instead of promising persistence', async () => {
    localStorage.setItem(SUPPORT_HISTORY_KEY, '{invalid json');
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.storageError).toMatch(/could not be read/);
    const setItem = vi.spyOn(Object.getPrototypeOf(localStorage), 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
    act(() => hook.result.current.remember('a'));
    expect(setItem).toHaveBeenCalledWith(SUPPORT_HISTORY_KEY, expect.any(String));
    expect(hook.result.current.sessionId).toBe('a');
    expect(hook.result.current.storageError).toMatch(/could not be saved/);
  });

  it('renames durably and deletes only after backend success, selecting another saved conversation', async () => {
    save(scopeA, ['a', 'b']);
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    await act(async () => hook.result.current.rename('a', '  Inventory follow-up  '));
    expect(backend.get('a')?.title).toBe('Inventory follow-up');
    expect(hook.result.current.sessions.find((session) => session.sessionId === 'a')?.title).toBe('Inventory follow-up');
    invoke.mockRejectedValueOnce(new Error('Delete failed'));
    await act(async () => { await expect(hook.result.current.remove('a')).rejects.toThrow('Delete failed'); });
    expect(hook.result.current.sessionId).toBe('a');
    await act(async () => hook.result.current.remove('a'));
    expect(hook.result.current.sessionId).toBe('b');
    expect(hook.result.current.sessions.map((session) => session.sessionId)).toEqual(['b']);
    expect(backend.has('a')).toBe(false);
  });

  it('updates timestamps and titles from the session feed and handles deletion elsewhere', async () => {
    save(scopeA, ['a', 'b']);
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    emit({ kind: 'index-changed', sessionId: 'b', entry: entry('b', 'Latest title', '2026-11-02T12:00:00Z') });
    expect(hook.result.current.sessions[0].title).toBe('Latest title');
    emit({ kind: 'index-changed', sessionId: 'a', entry: null });
    expect(hook.result.current.sessionId).toBe('b');
    expect(hook.result.current.sessions).toHaveLength(1);
  });

  it('does not overwrite feed updates with an older in-flight list response', async () => {
    save(scopeA, ['a']);
    let finish!: (value: { sessions: SessionIndexEntry[] }) => void;
    invoke.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const hook = renderHook(() => useSupportHistory(scopeA));
    emit({ kind: 'index-changed', sessionId: 'a', entry: entry('a', 'Newer title') });
    await act(async () => finish({ sessions: [entry('a', 'Old title')] }));
    expect(hook.result.current.sessions[0].title).toBe('Newer title');
  });

  it('suggests a compact title only while the default title has not been renamed', async () => {
    backend.set('a', entry('a'));
    save(scopeA, ['a']);
    const hook = renderHook(() => useSupportHistory(scopeA));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => hook.result.current.suggestTitle('  Help\nwith inventory  '));
    await waitFor(() => expect(hook.result.current.sessions[0].title).toBe('Help with inventory'));
    invoke.mockClear();
    act(() => hook.result.current.suggestTitle('Another question'));
    expect(invoke).not.toHaveBeenCalled();
  });
});
