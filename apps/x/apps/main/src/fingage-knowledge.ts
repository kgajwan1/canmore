import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import {
  FinGageKnowledgeQuerySchema,
  FinGageKnowledgeResultSchema,
  FinGageSupportKnowledgeRequestSchema,
  type FinGageKnowledgeQuery,
} from '@x/shared/dist/rowboat-host.js';
import type { KnowledgeIndex } from '@x/core/dist/knowledge/knowledge_index.js';
import type { FinGageSupportScope } from './fingage-support.js';

const MAX_NOTE_BYTES = 32_000;
const MAX_SHARED_NOTES = 50;
const TEXT_PAGE_CHARS = 1600;
const CURATED_NOTICE = 'User-selected curated notes; potentially stale or incomplete. File timestamps are not source-event dates. Verify exact email content and date-range coverage with live Gmail; use saved FinGage records for business quantities and financial facts.';

interface Dependencies {
  knowledgeDirectory: string;
  getIndex: () => KnowledgeIndex;
  authorizeSession: (sessionId: string) => Promise<FinGageSupportScope | { error: string }>;
  resolveAccountEmail: () => Promise<string | null>;
  now?: () => number;
}

type ReviewedNote = { sourceRef: string; hash: string };

export function createFinGageSupportKnowledgeHandler(read: (sessionId: string, input: FinGageKnowledgeQuery) => Promise<unknown>) {
  return async (payload: unknown) => {
    const { sessionId, ...input } = FinGageSupportKnowledgeRequestSchema.parse(payload);
    return FinGageKnowledgeResultSchema.parse(await read(sessionId, input));
  };
}

export function createFinGageKnowledgeService(dependencies: Dependencies) {
  const grants = new Map<string, Map<string, string>>();
  const previews = new Map<string, { sessionId: string; note: ReviewedNote; expiresAt: number }>();
  const now = dependencies.now ?? Date.now;

  async function authorize(sessionId: string) {
    const scope = await dependencies.authorizeSession(sessionId);
    if ('error' in scope) throw new Error(scope.error);
    const accountEmail = (await dependencies.resolveAccountEmail())?.trim().toLowerCase() ?? null;
    const currentScope = await dependencies.authorizeSession(sessionId);
    if ('error' in currentScope) throw new Error(currentScope.error);
    if (currentScope.ownerId !== scope.ownerId || currentScope.businessId !== scope.businessId ||
      currentScope.accountEmail !== scope.accountEmail || scope.accountEmail !== accountEmail) {
      throw new Error('The connected Gmail account changed. Close and reopen Support before sharing or reading knowledge.');
    }
    return scope;
  }

  function indexedNotes() {
    const index = dependencies.getIndex();
    return [...new Map([
      ...index.people, ...index.organizations, ...index.projects, ...index.topics, ...index.other,
    ].filter((note) => note.file.length <= 500).map((note) => [note.file, {
      sourceRef: note.file,
      title: note.name.slice(0, 200),
    }])).values()].sort((a, b) => a.sourceRef.localeCompare(b.sourceRef));
  }

  async function readNote(sourceRef: string) {
    if (sourceRef.includes('\\') || sourceRef.includes('\0') || path.posix.isAbsolute(sourceRef) ||
      path.posix.normalize(sourceRef) !== sourceRef || sourceRef.startsWith('../') || !sourceRef.endsWith('.md')) {
      throw new Error('Invalid knowledge note reference.');
    }
    const root = await fs.realpath(dependencies.knowledgeDirectory);
    const target = path.resolve(root, sourceRef);
    if (!target.startsWith(`${root}${path.sep}`) || await fs.realpath(target) !== target) {
      throw new Error('Knowledge notes must be regular files inside the knowledge workspace, without symbolic links.');
    }
    const file = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_NOTE_BYTES) throw new Error('Only notes up to 32,000 bytes can be reviewed and shared.');
      const buffer = Buffer.alloc(MAX_NOTE_BYTES + 1);
      let length = 0;
      for (;;) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
        length += bytesRead;
        if (length > MAX_NOTE_BYTES) throw new Error('The note exceeds the review size limit.');
        if (!bytesRead) break;
      }
      const bytes = buffer.subarray(0, length);
      const text = bytes.toString('utf8');
      return {
        sourceRef,
        title: (text.match(/^#\s+(.+)$/m)?.[1] ?? path.basename(sourceRef, '.md')).slice(0, 200),
        text,
        hash: createHash('sha256').update(bytes).digest('hex'),
        fileModifiedAt: stat.mtime.toISOString(),
      };
    } finally {
      await file.close();
    }
  }

  function requireIndexed(sourceRef: string) {
    if (!indexedNotes().some((note) => note.sourceRef === sourceRef)) throw new Error('This note is not in the existing knowledge index.');
  }

  return {
    async list(sessionId: string, query: string, offset: number) {
      await authorize(sessionId);
      const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
      const notes = indexedNotes().filter((note) => terms.every((term) => `${note.title} ${note.sourceRef}`.toLowerCase().includes(term)));
      const end = offset + 20;
      return {
        notes: notes.slice(offset, end).map((note) => ({ ...note, shared: grants.get(sessionId)?.has(note.sourceRef) ?? false })),
        totalMatches: notes.length,
        nextOffset: end < notes.length ? end : null,
      };
    },

    async preview(sessionId: string, sourceRef: string) {
      await authorize(sessionId);
      requireIndexed(sourceRef);
      const { hash, ...note } = await readNote(sourceRef);
      await authorize(sessionId);
      for (const [id, preview] of previews) if (preview.expiresAt <= now() || preview.sessionId === sessionId) previews.delete(id);
      const previewId = randomUUID();
      previews.set(previewId, { sessionId, note: { sourceRef, hash }, expiresAt: now() + 10 * 60_000 });
      return { ...note, previewId };
    },

    async share(sessionId: string, previewId: string) {
      await authorize(sessionId);
      const preview = previews.get(previewId);
      if (!preview || preview.sessionId !== sessionId || preview.expiresAt <= now()) throw new Error('Review this note again before sharing it.');
      requireIndexed(preview.note.sourceRef);
      const note = await readNote(preview.note.sourceRef);
      if (note.hash !== preview.note.hash) throw new Error('The note changed. Review its current contents before sharing it.');
      await authorize(sessionId);
      const shared = grants.get(sessionId) ?? new Map<string, string>();
      if (!shared.has(note.sourceRef) && shared.size >= MAX_SHARED_NOTES) throw new Error('At most 50 notes may be shared with one support conversation.');
      shared.set(note.sourceRef, note.hash);
      grants.set(sessionId, shared);
      previews.delete(previewId);
      return { success: true as const };
    },

    async revoke(sessionId: string, sourceRef: string) {
      const scope = await dependencies.authorizeSession(sessionId);
      if ('error' in scope) throw new Error(scope.error);
      grants.get(sessionId)?.delete(sourceRef);
      return { success: true as const };
    },

    async read(sessionId: string, rawInput: unknown) {
      const input = FinGageKnowledgeQuerySchema.parse(rawInput);
      await authorize(sessionId);
      const shared = grants.get(sessionId);
      if (input.sourceRef && !shared?.has(input.sourceRef)) throw new Error('This note has not been explicitly shared with this support conversation.');
      const indexed = new Set(indexedNotes().map((note) => note.sourceRef));
      const terms = input.query.toLowerCase().split(/\s+/).filter(Boolean);
      const matches: Array<Awaited<ReturnType<typeof readNote>>> = [];
      let unavailableNotes = 0;
      for (const [sourceRef, hash] of shared ?? []) {
        if (input.sourceRef && sourceRef !== input.sourceRef) continue;
        if (!indexed.has(sourceRef)) { unavailableNotes += 1; continue; }
        try {
          const note = await readNote(sourceRef);
          if (note.hash !== hash) { unavailableNotes += 1; continue; }
          if (terms.every((term) => `${note.title} ${note.text}`.toLowerCase().includes(term))) matches.push(note);
        } catch {
          unavailableNotes += 1;
        }
      }
      await authorize(sessionId);
      const stillShared = matches.filter((note) => grants.get(sessionId)?.get(note.sourceRef) === note.hash);
      const end = input.offset + input.limit;
      const records = stillShared.slice(input.offset, end).map((note) => {
        const start = input.sourceRef ? input.textOffset : Math.max(0, terms.length ? note.text.toLowerCase().indexOf(terms[0]) - 200 : 0);
        const text = note.text.slice(start, start + TEXT_PAGE_CHARS);
        return {
          sourceRef: note.sourceRef,
          title: note.title,
          fileModifiedAt: note.fileModifiedAt,
          text,
          textOffset: start,
          nextTextOffset: start + text.length < note.text.length ? start + text.length : null,
          totalTextChars: note.text.length,
        };
      });
      return {
        source: 'user-selected-knowledge',
        notice: CURATED_NOTICE,
        retrievedAt: new Date(now()).toISOString(),
        totalMatches: stillShared.length,
        nextOffset: end < stillShared.length ? end : null,
        hasMore: end < stillShared.length,
        unavailableNotes,
        requiresReview: unavailableNotes > 0,
        records,
      };
    },
  };
}
