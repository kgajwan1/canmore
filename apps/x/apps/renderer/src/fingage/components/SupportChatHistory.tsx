import { useState } from 'react';
import { History, Pencil, Plus, Trash2 } from 'lucide-react';
import type { SessionIndexEntry } from '@x/shared/src/sessions';
import { formatRelativeTime } from '@/lib/relative-time';

export function SupportChatHistory({ sessions, sessionId, onSelect, onNew, onRename, onDelete }: {
  sessions: SessionIndexEntry[];
  sessionId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const matches = sessions.filter((entry) => (entry.title ?? 'Untitled chat').toLowerCase().includes(query.trim().toLowerCase()));

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await operation();
      setEditing(null);
      setDeleting(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The conversation could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Chat history" className="mt-4 shrink-0 border-b border-slate-200 pb-3 text-sm">
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-expanded={expanded} aria-controls="support-chat-list" onClick={() => setExpanded(!expanded)} className="flex items-center gap-2 rounded px-2 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">
          <History size={16} /> Chats ({sessions.length})
        </button>
        <button type="button" disabled={busy || !sessionId} onClick={() => { setEditing(null); setDeleting(null); setError(null); onNew(); }} className="flex items-center gap-1 rounded px-2 py-1.5 font-semibold text-indigo-600 hover:bg-indigo-50 disabled:opacity-50">
          <Plus size={16} /> New chat
        </button>
      </div>
      {expanded && <div id="support-chat-list" className="mt-2">
        <input type="search" aria-label="Search chats" placeholder="Search chats…" value={query} onChange={(event) => setQuery(event.target.value)} className="mb-2 w-full rounded-lg border border-slate-200 px-3 py-2" />
        <ul aria-label="Saved conversations" className="max-h-52 space-y-1 overflow-y-auto">
          {matches.map((entry) => {
            const chatTitle = entry.title || 'Untitled chat';
            return <li key={entry.sessionId} className={`rounded-lg border p-2 ${entry.sessionId === sessionId ? 'border-indigo-200 bg-indigo-50' : 'border-transparent hover:bg-slate-50'}`}>
              {editing === entry.sessionId ? <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void run(() => onRename(entry.sessionId, title)); }}>
                <input autoFocus aria-label="Conversation title" maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1" />
                <button type="submit" disabled={busy || !title.trim()} className="text-indigo-700 disabled:opacity-50">Save</button>
                <button type="button" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
              </form> : <div className="flex items-center gap-1">
                <button type="button" disabled={busy} aria-current={entry.sessionId === sessionId ? 'true' : undefined} onClick={() => { setDeleting(null); setError(null); onSelect(entry.sessionId); setExpanded(false); }} className="min-w-0 flex-1 text-left">
                  <span className="block truncate font-medium text-slate-800">{chatTitle}</span>
                  <time dateTime={entry.updatedAt} title={new Date(entry.updatedAt).toLocaleString()} className="text-xs text-slate-500">{formatRelativeTime(entry.updatedAt)}</time>
                  {(entry.latestTurnStatus === 'idle' || entry.latestTurnStatus === 'suspended') && <span className="ml-2 text-xs text-indigo-700">Unfinished</span>}
                </button>
                <button type="button" disabled={busy} aria-label={`Rename ${chatTitle}`} onClick={() => { setTitle(chatTitle); setEditing(entry.sessionId); setDeleting(null); setError(null); }} className="rounded p-1.5 text-slate-500 hover:bg-white"><Pencil size={14} /></button>
                <button type="button" disabled={busy} aria-label={`Delete ${chatTitle}`} onClick={() => { setDeleting(entry.sessionId); setError(null); }} className="rounded p-1.5 text-slate-500 hover:bg-white hover:text-rose-700"><Trash2 size={14} /></button>
              </div>}
              {deleting === entry.sessionId && <div className="mt-2 text-xs text-slate-700">
                <p>Delete this conversation permanently? This cannot be undone.</p>
                <div className="mt-2 flex gap-3">
                  <button type="button" disabled={busy} onClick={() => void run(() => onDelete(entry.sessionId))} className="font-semibold text-rose-700">Delete conversation</button>
                  <button type="button" disabled={busy} onClick={() => setDeleting(null)}>Keep conversation</button>
                </div>
              </div>}
            </li>;
          })}
        </ul>
        {!matches.length && <p className="py-2 text-xs text-slate-500">{query.trim() ? 'No matching chats.' : 'No saved conversations yet.'}</p>}
        {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      </div>}
    </section>
  );
}
