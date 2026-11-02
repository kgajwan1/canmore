import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { KnowledgeIndex } from '@x/core/dist/knowledge/knowledge_index.js';
import { FinGageKnowledgeQuerySchema } from '@x/shared/dist/rowboat-host.js';
import { createFinGageSupportService } from './fingage-support.js';
import { createFinGageKnowledgeService, createFinGageSupportKnowledgeHandler } from './fingage-knowledge.js';

type Scope = { ownerId: string; businessId: string; accountEmail: string | null };

async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fingage-knowledge-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const index: KnowledgeIndex = { people: [], organizations: [], projects: [], topics: [], other: [], buildTime: '2020-01-01T00:00:00Z' };
  let owner = 'owner-a';
  let account: string | null = 'a@example.test';
  let time = Date.parse('2026-11-01T00:00:00Z');
  let accountError = false;
  const scopes = new Map<string, Scope>();
  scopes.set('session-a', { ownerId: owner, businessId: 'business-a', accountEmail: account });
  scopes.set('session-b', { ownerId: owner, businessId: 'business-b', accountEmail: account });
  const service = createFinGageKnowledgeService({
    knowledgeDirectory: root,
    getIndex: () => index,
    authorizeSession: async (sessionId) => {
      const scope = scopes.get(sessionId);
      if (!scope) return { error: 'scope expired or absent' };
      if (scope.ownerId !== owner) throw new Error('owner changed');
      return scope;
    },
    resolveAccountEmail: async () => { if (accountError) throw new Error('authorization unavailable'); return account; },
    now: () => time,
  });
  async function note(sourceRef: string, text: string) {
    await fs.mkdir(path.dirname(path.join(root, sourceRef)), { recursive: true });
    await fs.writeFile(path.join(root, sourceRef), text);
    if (!index.other.some((entry) => entry.file === sourceRef)) index.other.push({ file: sourceRef, name: text.split('\n')[0].replace(/^# /, ''), folder: 'Notes', aliases: [] });
  }
  async function share(sourceRef: string, sessionId = 'session-a') {
    const preview = await service.preview(sessionId, sourceRef);
    await service.share(sessionId, preview.previewId);
    return preview;
  }
  return { service, note, share, index, root, scopes,
    owner: (value: string) => { owner = value; },
    account: (value: string | null) => { account = value; },
    accountFailure: () => { accountError = true; },
    advance: (value: number) => { time += value; },
  };
}

test('unscoped and mixed-business workspace notes fail closed until explicitly reviewed', async (t) => {
  const f = await fixture(t);
  await f.note('People/Alice.md', '# Alice\nPersonal and business history. [[Projects/Secret]]');
  const empty = await f.service.read('session-a', {});
  assert.deepEqual(empty.records, []);
  assert.equal(JSON.stringify(empty).includes('Alice'), false);
  await assert.rejects(f.service.read('session-a', { sourceRef: 'People/Alice.md' }), /not been explicitly shared/);
  const preview = await f.share('People/Alice.md');
  assert.ok(preview.text.includes('Personal and business'));
  const result = await f.service.read('session-a', { query: 'Alice' });
  assert.equal(result.records[0]?.sourceRef, 'People/Alice.md');
  assert.match(result.records[0]!.fileModifiedAt, /^\d{4}-/);
  assert.match(result.notice, /potentially stale or incomplete/);
  assert.match(result.notice, /not source-event dates/);
  assert.match(result.notice, /live Gmail/);
  assert.equal(JSON.stringify(result).includes(f.root), false);
  await assert.rejects(f.service.read('session-a', { sourceRef: 'Projects/Secret.md' }), /not been explicitly shared/);
});

test('grants are isolated by conversation, business, owner and verified Gmail account', async (t) => {
  const f = await fixture(t);
  await f.note('People/Alice.md', '# Alice\nDelivery commitment');
  await f.share('People/Alice.md');
  assert.deepEqual((await f.service.read('session-b', {})).records, []);
  await assert.rejects(f.service.read('missing', {}), /scope expired/);
  f.owner('owner-b');
  await assert.rejects(f.service.read('session-a', {}), /owner changed/);
  f.owner('owner-a');
  f.account('b@example.test');
  await assert.rejects(f.service.read('session-a', {}), /Gmail account changed/);
  await assert.rejects(f.service.preview('session-a', 'People/Alice.md'), /Gmail account changed/);
  f.account(null);
  await assert.rejects(f.service.read('session-a', {}), /Gmail account changed/);
  f.scopes.set('business-only', { ownerId: 'owner-a', businessId: 'business-a', accountEmail: null });
  assert.deepEqual((await f.service.read('business-only', {})).records, []);
  f.account('c@example.test');
  await assert.rejects(f.service.read('business-only', {}), /Gmail account changed/);
});

test('changed and deleted notes never return unreviewed content; approval checks exact reviewed version', async (t) => {
  const f = await fixture(t);
  await f.note('Projects/Delivery.md', '# Delivery\nOriginal commitment');
  const first = await f.service.preview('session-a', 'Projects/Delivery.md');
  await f.note('Projects/Delivery.md', '# Delivery\nPrivate new material');
  await assert.rejects(f.service.share('session-a', first.previewId), /note changed/);
  await f.share('Projects/Delivery.md');
  await f.note('Projects/Delivery.md', '# Delivery\nAnother unapproved update');
  const stale = await f.service.read('session-a', {});
  assert.deepEqual(stale.records, []);
  assert.equal(stale.requiresReview, true);
  assert.equal(stale.unavailableNotes, 1);
  assert.equal(JSON.stringify(stale).includes('unapproved update'), false);
  await f.share('Projects/Delivery.md');
  assert.equal((await f.service.read('session-a', {})).records.length, 1);
  await fs.unlink(path.join(f.root, 'Projects/Delivery.md'));
  assert.deepEqual((await f.service.read('session-a', {})).records, []);
});

test('preview tokens are single-use, expiring, session-bound and revocation prevents future retrieval', async (t) => {
  const f = await fixture(t);
  await f.note('Topics/Delivery.md', '# Delivery\nA commitment');
  const preview = await f.service.preview('session-a', 'Topics/Delivery.md');
  await assert.rejects(f.service.share('session-b', preview.previewId), /Review this note again/);
  f.advance(10 * 60_000 + 1);
  await assert.rejects(f.service.share('session-a', preview.previewId), /Review this note again/);
  const shared = await f.share('Topics/Delivery.md');
  await assert.rejects(f.service.share('session-a', shared.previewId), /Review this note again/);
  await f.service.revoke('session-a', 'Topics/Delivery.md');
  assert.deepEqual((await f.service.read('session-a', {})).records, []);
  await f.share('Topics/Delivery.md');
  f.accountFailure();
  await f.service.revoke('session-a', 'Topics/Delivery.md');
});

test('bounded note matching and text continuation retain stable source references', async (t) => {
  const f = await fixture(t);
  for (let i = 0; i < 12; i++) {
    await f.note(`Topics/Delivery${i}.md`, `# Delivery ${i}\n${'relationship history '.repeat(500)}`);
    await f.share(`Topics/Delivery${i}.md`);
  }
  const page = await f.service.read('session-a', { query: 'relationship', limit: 10 });
  assert.equal(page.records.length, 10);
  assert.equal(page.nextOffset, 10);
  assert.equal(page.hasMore, true);
  assert.ok(page.records.every((record) => record.text.length <= 1600));
  const last = await f.service.read('session-a', { query: 'relationship', offset: page.nextOffset });
  assert.equal(last.records.length, 2);
  assert.equal(last.nextOffset, null);
  const first = page.records[0]!;
  const more = await f.service.read('session-a', { sourceRef: first.sourceRef, textOffset: first.nextTextOffset });
  assert.equal(more.records[0]?.textOffset, first.nextTextOffset);
  assert.equal(more.records[0]?.sourceRef, first.sourceRef);
  assert.equal(FinGageKnowledgeQuerySchema.safeParse({ limit: 11 }).success, false);
  assert.equal(FinGageKnowledgeQuerySchema.safeParse({ businessId: 'other' }).success, false);
});

test('sharing is bounded to fifty reviewed notes and the human-only index is paginated', async (t) => {
  const f = await fixture(t);
  for (let i = 0; i < 51; i++) {
    const ref = `Topics/Note${i}.md`;
    await f.note(ref, `# Note ${i}\nCurated history`);
    if (i < 50) await f.share(ref);
  }
  await assert.rejects(f.share('Topics/Note50.md'), /At most 50 notes/);
  const page = await f.service.list('session-a', '', 0);
  assert.equal(page.notes.length, 20);
  assert.equal(page.nextOffset, 20);
  assert.equal(page.totalMatches, 51);
  assert.equal((await f.service.list('session-a', '', 40)).nextOffset, null);
});

test('existing index categories are reused and no duplicate graph is built', async (t) => {
  const f = await fixture(t);
  for (const [category, folder] of [['people', 'People'], ['organizations', 'Organizations'], ['projects', 'Projects'], ['topics', 'Topics']] as const) {
    await f.note(`${folder}/Delivery.md`, '# Delivery\nExisting linked history');
    const entry = f.index.other.pop()!;
    f.index[category].push({ ...entry, keywords: [] });
    await f.share(entry.file);
  }
  assert.equal((await f.service.read('session-a', { query: 'history' })).totalMatches, 4);
  const page = await f.service.list('session-a', 'Delivery', 0);
  assert.equal(page.notes.length, 4);
  assert.ok(page.notes.every((note) => note.shared));
});

test('invalid references, symlinks and oversized notes cannot be shared', async (t) => {
  const f = await fixture(t);
  await f.note('Topics/Large.md', 'x'.repeat(32_001));
  await assert.rejects(f.service.preview('session-a', 'Topics/Large.md'), /32,000 bytes/);
  const external = path.join(path.dirname(f.root), `${path.basename(f.root)}-external.md`);
  await fs.writeFile(external, 'Private data outside knowledge');
  t.after(() => fs.rm(external, { force: true }));
  await fs.symlink(external, path.join(f.root, 'Topics/Link.md'));
  f.index.other.push({ file: 'Topics/Link.md', name: 'Link', folder: 'Topics', aliases: [] });
  await assert.rejects(f.service.preview('session-a', 'Topics/Link.md'), /symbolic links/);
  f.index.other.push({ file: '../escape.md', name: 'Escape', folder: '.', aliases: [] });
  await assert.rejects(f.service.preview('session-a', '../escape.md'), /Invalid knowledge/);
  await assert.rejects(f.service.preview('session-a', 'not-indexed.md'), /not in the existing knowledge index/);
});

test('relay payloads reject scope overrides and propagate authorization failures without fabricated knowledge', async (t) => {
  const f = await fixture(t);
  const handler = createFinGageSupportKnowledgeHandler(f.service.read);
  await assert.rejects(handler({ sessionId: 'session-a', ownerId: 'other' }));
  await assert.rejects(handler({ sessionId: 'session-a', path: '/tmp/private' }));
  f.accountFailure();
  await assert.rejects(handler({ sessionId: 'session-a' }), /authorization unavailable/);
});

test('support session binding cannot be refreshed into another business, owner or Gmail address', async () => {
  const service = createFinGageSupportService({
    resolveOwnerId: async () => 'owner',
    resolveBusinessPath: async (businessId) => ({ ownerId: 'owner', businessId, filePath: '/unused' }),
    isDatabaseConfigured: () => false,
    loadBusinessSnapshot: async () => null,
    loadAvailability: async () => ({ location: null, commitments: [] }),
    readInventoryAvailability: async () => ({ status: 'not-found', location: null, matches: [] }),
    loadLocalSnapshot: async () => { throw new Error('unused'); },
    loadLocalAvailability: async () => ({ location: null, commitments: [] }),
  });
  await service.setContext('session', 'business-a', 'A@example.test');
  await service.setContext('session', 'business-a', 'a@example.test');
  await assert.rejects(service.setContext('session', 'business-b', 'a@example.test'), /new support session/);
  await assert.rejects(service.setContext('session', 'business-a', 'b@example.test'), /new support session/);
  await assert.rejects(service.setContext('session', 'business-a'), /new support session/);
});
