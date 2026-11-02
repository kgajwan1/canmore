import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import type { SessionIndexEntry } from '@x/shared/src/sessions';
import { subscribeSessionFeed } from '@/lib/session-chat/feed';

export const SUPPORT_HISTORY_KEY = 'fingage.support-history.v1';
export const SUPPORT_CHAT_TITLE = 'Canmore Support';

const HistoryScope = z.object({
  scope: z.string(),
  sessionIds: z.array(z.string().min(1)),
  activeSessionId: z.string().min(1).nullable(),
}).refine((entry) => entry.activeSessionId === null || entry.sessionIds.includes(entry.activeSessionId));
const History = z.array(HistoryScope);
type ScopeHistory = z.infer<typeof HistoryScope>;
type Registry = Map<string, ScopeHistory>;
const emptyHistory = (scope: string): ScopeHistory => ({ scope, sessionIds: [], activeSessionId: null });

function readHistory(): { registry: Registry; error: string | null } {
  try {
    const entries = History.parse(JSON.parse(localStorage.getItem(SUPPORT_HISTORY_KEY) ?? '[]'));
    return { registry: new Map(entries.map((entry) => [entry.scope, entry])), error: null };
  } catch {
    return { registry: new Map(), error: 'The saved chat list could not be read. Conversation content is still stored by Rowboat.' };
  }
}

export function useSupportHistory(scope: string | null) {
  const [saved] = useState(readHistory);
  const registry = useRef(saved.registry);
  const [histories, setHistories] = useState(saved.registry);
  const [storageError, setStorageError] = useState(saved.error);
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ scope, attempt }), [scope, attempt]);
  const [index, setIndex] = useState<{
    request: typeof request | null;
    error: string | null;
    entries: Map<string, SessionIndexEntry>;
  }>({ request: null, error: null, entries: new Map() });

  const update = useCallback((key: string, change: (current: ScopeHistory) => ScopeHistory) => {
    const next = new Map(registry.current);
    next.set(key, change(next.get(key) ?? emptyHistory(key)));
    registry.current = next;
    setHistories(next);
    try {
      localStorage.setItem(SUPPORT_HISTORY_KEY, JSON.stringify([...next.values()]));
      setStorageError(null);
    } catch {
      setStorageError('The chat list could not be saved on this device. Conversations may not reappear here after restarting.');
    }
  }, []);

  useEffect(() => {
    const scope = request.scope;
    if (scope === null) return;
    let active = true;
    let loaded = false;
    const changes = new Map<string, SessionIndexEntry | null>();
    const unsubscribe = subscribeSessionFeed((event) => {
      if (event.kind !== 'index-changed') return;
      changes.set(event.sessionId, event.entry);
      if (loaded && active) setIndex((current) => {
        const entries = new Map(current.entries);
        if (event.entry) entries.set(event.sessionId, event.entry);
        else entries.delete(event.sessionId);
        return { ...current, entries };
      });
      if (event.entry === null) {
        for (const [key, history] of registry.current) {
          if (history.sessionIds.includes(event.sessionId)) update(key, (current) => {
            const sessionIds = current.sessionIds.filter((id) => id !== event.sessionId);
            return { ...current, sessionIds, activeSessionId: current.activeSessionId === event.sessionId ? sessionIds[0] ?? null : current.activeSessionId };
          });
        }
      }
    });
    void window.ipc.invoke('sessions:list', {}).then(({ sessions }) => {
      if (!active) return;
      const entries = new Map(sessions.map((entry) => [entry.sessionId, entry]));
      for (const [id, entry] of changes) {
        if (entry) entries.set(id, entry);
        else entries.delete(id);
      }
      const history = registry.current.get(scope);
      if (history?.sessionIds.some((id) => !entries.has(id))) update(scope, (current) => {
        const sessionIds = current.sessionIds.filter((id) => entries.has(id));
        return { ...current, sessionIds, activeSessionId: current.activeSessionId && entries.has(current.activeSessionId) ? current.activeSessionId : sessionIds[0] ?? null };
      });
      loaded = true;
      setIndex({ request, error: null, entries });
    }).catch((error: unknown) => {
      if (active) setIndex((current) => ({ ...current, request, error: error instanceof Error ? error.message : 'Chat history is unavailable.' }));
    });
    return () => { active = false; unsubscribe(); };
  }, [request, update]);

  const history = scope === null ? emptyHistory('') : histories.get(scope) ?? emptyHistory(scope);
  const sessionId = history.activeSessionId;
  const sessions = history.sessionIds.flatMap((id) => {
    const entry = index.entries.get(id);
    return entry ? [entry] : [];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const remember = useCallback((id: string) => {
    if (scope === null) return;
    update(scope, (current) => ({ ...current, sessionIds: [...new Set([id, ...current.sessionIds])], activeSessionId: current.activeSessionId ?? id }));
    setIndex((current) => {
      if (current.entries.has(id)) return current;
      const now = new Date().toISOString();
      return { ...current, entries: new Map(current.entries).set(id, {
        sessionId: id, title: SUPPORT_CHAT_TITLE, createdAt: now, updatedAt: now, turnCount: 0, latestTurnStatus: 'none',
      }) };
    });
  }, [scope, update]);

  const select = useCallback((id: string | null) => {
    if (scope === null) return;
    update(scope, (current) => id === null || current.sessionIds.includes(id) ? { ...current, activeSessionId: id } : current);
  }, [scope, update]);

  const rename = useCallback(async (id: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed || scope === null || !registry.current.get(scope)?.sessionIds.includes(id)) return;
    await window.ipc.invoke('sessions:setTitle', { sessionId: id, title: trimmed });
    setIndex((current) => {
      const entry = current.entries.get(id);
      return entry ? { ...current, entries: new Map(current.entries).set(id, { ...entry, title: trimmed }) } : current;
    });
  }, [scope]);

  const remove = useCallback(async (id: string) => {
    if (scope === null || !registry.current.get(scope)?.sessionIds.includes(id)) return;
    await window.ipc.invoke('sessions:delete', { sessionId: id });
    update(scope, (current) => {
      const sessionIds = current.sessionIds.filter((existing) => existing !== id);
      return { ...current, sessionIds, activeSessionId: current.activeSessionId === id ? sessionIds[0] ?? null : current.activeSessionId };
    });
  }, [scope, update]);

  const suggestTitle = useCallback((text: string) => {
    if (!sessionId || index.entries.get(sessionId)?.title !== SUPPORT_CHAT_TITLE) return;
    void rename(sessionId, text.replace(/\s+/g, ' ').trim().slice(0, 80)).catch(() => undefined);
  }, [sessionId, index.entries, rename]);

  return {
    sessionId, sessions, remember, select, rename, remove, suggestTitle, storageError,
    loading: index.request !== request,
    error: index.request === request ? index.error : null,
    retry: () => setAttempt((current) => current + 1),
  };
}
