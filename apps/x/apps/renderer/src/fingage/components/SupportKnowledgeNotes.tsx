import { useEffect, useRef, useState } from 'react';
import type { IPCChannels } from '@x/shared/dist/ipc';

type NoteList = IPCChannels['fingage:knowledgeList']['res'];
type NotePreview = IPCChannels['fingage:knowledgePreview']['res'];

export function SupportKnowledgeNotes({ sessionId, businessId, accountEmail }: {
  sessionId: string;
  businessId: string;
  accountEmail: string | null;
}) {
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [notes, setNotes] = useState<NoteList | null>(null);
  const [preview, setPreview] = useState<NotePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await window.ipc.invoke('fingage:supportContextSet', { sessionId, businessId, accountEmail });
      if (active.current) await operation();
    } catch (failure) {
      if (active.current) setError(failure instanceof Error ? failure.message : 'Knowledge notes are unavailable.');
    } finally {
      if (active.current) setBusy(false);
    }
  }

  async function load(nextOffset = 0) {
    const result = await window.ipc.invoke('fingage:knowledgeList', { sessionId, query, offset: nextOffset });
    if (active.current) { setNotes(result); setOffset(nextOffset); }
  }

  return (
    <details className="mb-2 max-h-80 shrink-0 overflow-y-auto rounded-lg border border-slate-200 p-2 text-xs text-slate-600">
      <summary className="cursor-pointer font-semibold">Knowledge notes shared with Support</summary>
      <p className="my-2">Nothing is shared automatically. Review each note before sharing it with this conversation's business and {accountEmail ? `Gmail account (${accountEmail})` : 'business-only scope'}. Notes may contain personal or mixed-business history. Shared text may be sent to the configured AI provider and remain in conversation history.</p>
      <p className="mb-2">Changed notes require review again. Sharing ends when the app restarts; removing access cannot erase text already included in this conversation.</p>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); setPreview(null); void run(() => load()); }}>
        <input type="search" aria-label="Find knowledge notes" value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} className="min-w-0 flex-1 rounded border border-slate-300 bg-transparent p-1" />
        <button type="submit" disabled={busy} className="underline disabled:opacity-50">Browse notes</button>
      </form>
      {error && <p role="alert" className="mt-2 text-rose-700">{error}</p>}
      {notes && <>
        <p className="my-2">{notes.totalMatches} indexed notes match. Only explicitly shared notes are searchable by Support.</p>
        <ul className="space-y-2">
          {notes.notes.map((note) => <li key={note.sourceRef} className="flex items-start justify-between gap-2">
            <span className="min-w-0 break-words">{note.title || note.sourceRef}<span className="block text-[10px]">{note.sourceRef}</span></span>
            <span className="flex shrink-0 gap-2">
              <button type="button" disabled={busy} className="underline" onClick={() => void run(async () => {
                setPreview(null);
                const result = await window.ipc.invoke('fingage:knowledgePreview', { sessionId, sourceRef: note.sourceRef });
                if (active.current) setPreview(result);
              })}>Review</button>
              {note.shared && <button type="button" disabled={busy} className="underline" onClick={() => void run(async () => {
                await window.ipc.invoke('fingage:knowledgeRevoke', { sessionId, sourceRef: note.sourceRef });
                if (active.current) setNotes((current) => current && ({ ...current, notes: current.notes.map((entry) => entry.sourceRef === note.sourceRef ? { ...entry, shared: false } : entry) }));
              })}>Remove access</button>}
            </span>
          </li>)}
        </ul>
        <div className="mt-2 flex gap-3">
          {offset > 0 && <button type="button" disabled={busy} className="underline" onClick={() => void run(() => load(Math.max(0, offset - 20)))}>Previous notes</button>}
          {notes.nextOffset !== null && <button type="button" disabled={busy} className="underline" onClick={() => void run(() => load(notes.nextOffset!))}>Next notes</button>}
        </div>
      </>}
      {preview && <section aria-label="Knowledge note review" className="mt-3 border-t border-slate-200 pt-2">
        <h4 className="font-semibold">{preview.title}</h4>
        <p>File modified: {preview.fileModifiedAt}. Curated context, not verified mailbox history.</p>
        <pre className="my-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded bg-slate-100 p-2 text-slate-800">{preview.text}</pre>
        <button type="button" disabled={busy} className="font-semibold underline" onClick={() => void run(async () => {
          await window.ipc.invoke('fingage:knowledgeShare', { sessionId, previewId: preview.previewId });
          if (active.current) {
            setNotes((current) => current && ({ ...current, notes: current.notes.map((entry) => entry.sourceRef === preview.sourceRef ? { ...entry, shared: true } : entry) }));
            setPreview(null);
          }
        })}>Share this reviewed note with Support</button>
        <button type="button" disabled={busy} className="ml-3 underline" onClick={() => setPreview(null)}>Cancel review</button>
      </section>}
      {busy && <p role="status" className="mt-2">Loading knowledge notes…</p>}
    </details>
  );
}
