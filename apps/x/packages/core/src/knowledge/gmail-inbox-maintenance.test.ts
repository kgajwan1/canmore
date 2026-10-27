import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OAuth2Client } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let directory: string;
let cacheDir: string;
let stateFile: string;
let list: ReturnType<typeof vi.fn>;
const now = Date.parse('2026-10-27T03:00:00.000Z');
const interval = 15 * 60_000;

beforeEach(() => {
    vi.resetModules();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-maintenance-test-'));
    cacheDir = path.join(directory, 'inbox_lists');
    stateFile = path.join(directory, 'gmail_sync', 'sync_state.json');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify({ historyId: 'history-1', last_sync: '2026-10-27T02:59:00.000Z', last_recent_backfill: '2026-10-27T02:45:00.000Z' }));
    vi.doMock('../config/config.js', () => ({ WorkDir: directory }));
    vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    list = vi.fn().mockResolvedValue({ data: { threads: [] } });
});
afterEach(() => {
    vi.doUnmock('../config/config.js');
    vi.restoreAllMocks();
    vi.resetModules();
    fs.rmSync(directory, { recursive: true, force: true });
});

function cache(threadId: string, fetchedAt = new Date(now - 60_000).toISOString()) {
    fs.writeFileSync(path.join(cacheDir, `${threadId}.json`), JSON.stringify({ historyId: 'history-1', fetchedAt, provider: 'gmail', snapshot: { threadId, threadUrl: `https://mail.google.com/#all/${threadId}`, messages: [], preview: 'Saved preview' } }));
}
async function prune() {
    const { GoogleClientFactory } = await import('./google-client-factory.js');
    vi.spyOn(GoogleClientFactory, 'gmailClient').mockReturnValue({ users: { threads: { list } } } as unknown as ReturnType<typeof GoogleClientFactory.gmailClient>);
    const { pruneInboxCache } = await import('./sync_gmail.js');
    await pruneInboxCache(new OAuth2Client(), stateFile);
}

describe('conservative full-inbox maintenance', () => {
    it('does not walk the inbox on each 30-second incremental-sync tick', async () => {
        await prune();
        for (const elapsed of [30_000, 60_000, interval - 1]) {
            vi.mocked(Date.now).mockReturnValue(now + elapsed);
            await prune();
        }
        expect(list).toHaveBeenCalledOnce();
        vi.mocked(Date.now).mockReturnValue(now + interval);
        await prune();
        expect(list).toHaveBeenCalledTimes(2);
    });

    it('persists the attempt interval across module/process state resets without changing sync watermarks', async () => {
        await prune();
        const stored = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        expect(stored).toMatchObject({ historyId: 'history-1', last_sync: '2026-10-27T02:59:00.000Z', last_recent_backfill: '2026-10-27T02:45:00.000Z', last_inbox_prune_attempt: new Date(now).toISOString() });
        vi.resetModules();
        vi.mocked(Date.now).mockReturnValue(now + 30_000);
        await prune();
        expect(list).toHaveBeenCalledOnce();
    });

    it('fetches all pages before removing stale cache entries', async () => {
        cache('first'); cache('last'); cache('stale');
        list.mockResolvedValueOnce({ data: { threads: [{ id: 'first' }], nextPageToken: 'page-2' } });
        list.mockImplementationOnce(async () => {
            expect(fs.existsSync(path.join(cacheDir, 'stale.json'))).toBe(true);
            return { data: { threads: [{ id: 'last' }] } };
        });
        await prune();
        expect(list.mock.calls[1][0]).toMatchObject({ pageToken: 'page-2', maxResults: 500, labelIds: ['INBOX'] });
        expect(fs.existsSync(path.join(cacheDir, 'first.json'))).toBe(true);
        expect(fs.existsSync(path.join(cacheDir, 'last.json'))).toBe(true);
        expect(fs.existsSync(path.join(cacheDir, 'stale.json'))).toBe(false);
    });

    it('retains every cached thread after a failed page and does not retry the failed sweep on the next tick', async () => {
        cache('first'); cache('last'); cache('stale');
        list.mockResolvedValueOnce({ data: { threads: [{ id: 'first' }], nextPageToken: 'page-2' } });
        list.mockRejectedValueOnce(new Error('User-rate limit exceeded'));
        await prune();
        expect(fs.readdirSync(cacheDir).sort()).toEqual(['first.json', 'last.json', 'stale.json']);
        vi.mocked(Date.now).mockReturnValue(now + 30_000);
        await prune();
        expect(list).toHaveBeenCalledTimes(2);
    });

    it('does not remove cache entries refreshed after the full-inbox scan began', async () => {
        cache('old');
        list.mockImplementationOnce(async () => {
            cache('new', new Date(now + 1).toISOString());
            return { data: { threads: [] } };
        });
        await prune();
        expect(fs.existsSync(path.join(cacheDir, 'old.json'))).toBe(false);
        expect(fs.existsSync(path.join(cacheDir, 'new.json'))).toBe(true);
    });

    it('does not permanently skip maintenance if the saved timestamp is invalid or in the future', async () => {
        for (const timestamp of ['invalid', new Date(now + 24 * 60 * 60_000).toISOString()]) {
            fs.writeFileSync(stateFile, JSON.stringify({ last_inbox_prune_attempt: timestamp }));
            await prune();
        }
        expect(list).toHaveBeenCalledTimes(2);
    });
});
