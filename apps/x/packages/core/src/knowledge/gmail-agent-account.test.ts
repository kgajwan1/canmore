import { OAuth2Client } from 'google-auth-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleClientFactory } from './google-client-factory.js';
import * as store from './email/store.js';
import { getConnectionStatus, readThread, searchThreads, sendThreadReply, saveThreadDraft } from './sync_gmail.js';

const email = 'current@example.com';
const auth = new OAuth2Client();
const message = { to: 'recipient@example.com', subject: 'Update', bodyText: 'Please review.', bodyHtml: '', expectedAccountEmail: email };
let api: {
    users: {
        getProfile: ReturnType<typeof vi.fn>;
        messages: { list: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; attachments: { get: ReturnType<typeof vi.fn> } };
        threads: { get: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> };
        drafts: { create: ReturnType<typeof vi.fn> };
    };
};

beforeEach(() => {
    api = { users: {
        getProfile: vi.fn().mockResolvedValue({ data: { emailAddress: email } }),
        messages: { list: vi.fn().mockResolvedValue({ data: { messages: [] } }), send: vi.fn().mockResolvedValue({ data: { id: 'sent-message' } }), attachments: { get: vi.fn().mockResolvedValue({ data: { data: Buffer.from('image').toString('base64url') } }) } },
        threads: { get: vi.fn().mockRejectedValue(new Error('Thread not found')), list: vi.fn().mockResolvedValue({ data: { threads: [] } }) },
        drafts: { create: vi.fn().mockResolvedValue({ data: { id: 'draft-1' } }) },
    } }
    vi.spyOn(GoogleClientFactory, 'getClient').mockResolvedValue(auth);
    vi.spyOn(GoogleClientFactory, 'gmailClient').mockReturnValue(api as unknown as ReturnType<typeof GoogleClientFactory.gmailClient>);
    vi.spyOn(GoogleClientFactory, 'getCredentialStatus').mockResolvedValue({ connected: true, hasRequiredScopes: true, missingScopes: [] });
});
afterEach(() => vi.restoreAllMocks());

describe('Gmail agent account verification', () => {
    it('reports the actual mailbox profile after an account switch instead of a cached sender address', async () => {
        expect((await getConnectionStatus()).email).toBe(email);
        api.users.getProfile.mockResolvedValue({ data: { emailAddress: 'second@example.com' } });
        expect((await getConnectionStatus()).email).toBe('second@example.com');
        expect(api.users.getProfile).toHaveBeenCalledTimes(2);
    });

    it('rechecks the live address after a disconnected-to-different-account transition', async () => {
        expect((await getConnectionStatus()).email).toBe(email);
        vi.mocked(GoogleClientFactory.getCredentialStatus).mockResolvedValueOnce({ connected: false, hasRequiredScopes: false, missingScopes: [] });
        expect(await getConnectionStatus()).toMatchObject({ connected: false, email: null });
        api.users.getProfile.mockResolvedValueOnce({ data: { emailAddress: 'different@example.com' } });
        expect(await getConnectionStatus()).toMatchObject({ connected: true, hasRequiredScope: true, email: 'different@example.com' });
        expect(api.users.getProfile).toHaveBeenCalledTimes(2);
        expect(api.users.threads.list).not.toHaveBeenCalled();
        expect(api.users.threads.get).not.toHaveBeenCalled();
    });

    it('preserves temporary profile failures without claiming credentials are disconnected', async () => {
        const error = 'Gmail is temporarily rate-limited. Retry after 2026-10-27T00:00:00.000Z. Mailbox reads are paused; reconnecting is not required.';
        api.users.getProfile.mockRejectedValue(new Error(error));
        await expect(getConnectionStatus()).resolves.toMatchObject({ connected: true, hasRequiredScope: true, email: null, error });
        expect(api.users.getProfile).toHaveBeenCalledOnce();
    });

    it('checks the account on the exact Gmail client used for a send', async () => {
        expect(await sendThreadReply(message)).toEqual({ messageId: 'sent-message' });
        expect(api.users.getProfile).toHaveBeenCalledWith({ userId: 'me' });
        expect(api.users.messages.send).toHaveBeenCalledOnce();
        const raw = api.users.messages.send.mock.calls[0][0].requestBody.raw;
        expect(Buffer.from(raw, 'base64url').toString('utf8')).toContain(`From: ${email}`);
    });

    it('refuses to send if the account switched after the tool-level status check', async () => {
        api.users.getProfile.mockResolvedValue({ data: { emailAddress: 'second@example.com' } });
        expect(await sendThreadReply(message)).toMatchObject({ error: expect.stringContaining('account changed') });
        expect(api.users.messages.send).not.toHaveBeenCalled();
    });

    it('refuses to write a draft under a different account', async () => {
        api.users.getProfile.mockResolvedValue({ data: { emailAddress: 'second@example.com' } });
        expect(await saveThreadDraft(message)).toMatchObject({ error: expect.stringContaining('account changed') });
        expect(api.users.drafts.create).not.toHaveBeenCalled();
    });

    it('refuses to read or search with stale mailbox authorization', async () => {
        api.users.getProfile.mockResolvedValue({ data: { emailAddress: 'second@example.com' } });
        expect(await readThread('thread-1', email)).toMatchObject({ error: expect.stringContaining('account changed') });
        expect(await searchThreads('invoice', { expectedAccountEmail: email })).toMatchObject({ error: expect.stringContaining('account changed') });
        expect(api.users.threads.get).not.toHaveBeenCalled();
        expect(api.users.threads.list).not.toHaveBeenCalled();
    });

    it('fetches agent search results from the verified mailbox rather than reusing cached message content', async () => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [{ id: 'thread-1' }] } });
        api.users.threads.get.mockResolvedValue({ data: { messages: [] } });
        const inboxCache = vi.spyOn(store, 'readCachedSnapshot').mockImplementation(() => { throw new Error('Unexpected inbox cache read'); });
        const searchCache = vi.spyOn(store, 'readSearchSnapshot').mockImplementation(() => { throw new Error('Unexpected search cache read'); });
        expect(await searchThreads('invoice', { expectedAccountEmail: email })).toEqual({ threads: [] });
        expect(api.users.threads.get).toHaveBeenCalledExactlyOnceWith({ userId: 'me', id: 'thread-1', format: 'full' });
        expect(inboxCache).not.toHaveBeenCalled();
        expect(searchCache).not.toHaveBeenCalled();
    });

    it('uses metadata-only agent searches without replacing full mailbox search snapshots', async () => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [{ id: 'thread-1' }] } });
        api.users.threads.get.mockResolvedValue({ data: { messages: [{ id: 'message-1', snippet: 'Delivery update', payload: { headers: [{ name: 'From', value: 'sender@example.com' }, { name: 'Subject', value: 'Update' }] } }] } });
        vi.spyOn(store, 'readCachedSnapshot').mockReturnValue(null);
        const writeCache = vi.spyOn(store, 'writeSearchSnapshot').mockImplementation(() => undefined);
        const result = await searchThreads('in:inbox', { expectedAccountEmail: email, limit: 1, summaryOnly: true });
        expect(api.users.threads.get).toHaveBeenCalledExactlyOnceWith({ userId: 'me', id: 'thread-1', format: 'metadata', metadataHeaders: ['From', 'To', 'Date', 'Subject', 'Message-ID'] });
        expect(result.threads[0]).toMatchObject({ threadId: 'thread-1', subject: 'Update', preview: 'Delivery update' });
        expect(writeCache).not.toHaveBeenCalled();
        expect(api.users.messages.attachments.get).not.toHaveBeenCalled();
    });

    it('skips image downloads for plain-text agent reads while preserving rich mailbox reads', async () => {
        vi.spyOn(store, 'readCachedSnapshot').mockReturnValue(null);
        api.users.threads.get.mockResolvedValue({ data: { messages: [{ id: 'message-1', payload: {
            mimeType: 'multipart/related', headers: [{ name: 'Subject', value: 'Update' }],
            parts: [
                { mimeType: 'text/plain', body: { data: Buffer.from('Please confirm delivery.').toString('base64url') } },
                { mimeType: 'text/html', body: { data: Buffer.from('<p>Please confirm delivery.</p><img src="cid:photo">').toString('base64url') } },
                { mimeType: 'image/png', filename: 'photo.png', headers: [{ name: 'Content-ID', value: '<photo>' }], body: { attachmentId: 'attachment-1' } },
            ],
        } }] } });
        const agent = await readThread('thread-1', email, { includeBodyHtml: false });
        expect(agent.thread?.messages[0].body).toContain('Please confirm delivery.');
        expect(agent.thread?.messages[0].bodyHtml).toBeUndefined();
        expect(api.users.messages.attachments.get).not.toHaveBeenCalled();
        const mailbox = await readThread('thread-1', email);
        expect(mailbox.thread?.messages[0].bodyHtml).toContain('data:image/png;base64,');
        expect(api.users.messages.attachments.get).toHaveBeenCalledOnce();
    });

    it.each([false, true])('reports incomplete results when Gmail thread fetches are rate-limited (all failed: %s)', async (allFailed) => {
        const error = 'User-rate limit exceeded. Retry after 2026-10-26T22:51:38.553Z';
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        vi.spyOn(store, 'readCachedSnapshot').mockReturnValue(null);
        api.users.threads.list.mockResolvedValue({ data: { threads: [{ id: 'thread-1' }, { id: 'thread-2' }] } });
        api.users.threads.get.mockImplementation(async ({ id }: { id: string }) => {
            if (allFailed || id === 'thread-1') throw new Error(error);
            return { data: { messages: [{ id: 'message-2', snippet: 'Delivery', payload: { headers: [{ name: 'Subject', value: 'Delivery' }] } }] } };
        });
        const result = await searchThreads('in:inbox', { expectedAccountEmail: email, summaryOnly: true });
        expect(result.threads).toHaveLength(allFailed ? 0 : 1);
        expect(result.error).toContain('results are incomplete');
        expect(result.error).toContain(error);
        expect(api.users.threads.get).toHaveBeenCalledTimes(2);
    });

    it('returns provider listing errors instead of a successful no-match search', async () => {
        const error = 'User-rate limit exceeded. Retry after 2026-10-26T22:51:38.553Z';
        api.users.threads.list.mockRejectedValue(new Error(error));
        await expect(searchThreads('in:anywhere', { expectedAccountEmail: email, summaryOnly: true })).resolves.toMatchObject({ threads: [], error, nextContinuationToken: null, coverage: { status: 'partial', listingExhausted: false } });
        expect(api.users.threads.get).not.toHaveBeenCalled();
    });

    it('preserves legacy search behavior when no expected account is supplied', async () => {
        expect(await searchThreads('invoice')).toEqual({ threads: [] });
        expect(api.users.getProfile).not.toHaveBeenCalled();
        expect(api.users.threads.list).toHaveBeenCalledOnce();
    });

    it('keeps rich mailbox search cache reads and full-body caching unchanged', async () => {
        const cached = { threadId: 'cached', threadUrl: 'cached', messages: [{ id: 'cached-message', body: 'Rich cached body', bodyHtml: '<p>Rich cached body</p>' }] };
        api.users.threads.list.mockResolvedValue({ data: { threads: [{ id: 'cached' }, { id: 'fresh' }] } });
        vi.spyOn(store, 'readCachedSnapshot').mockImplementation((id) => id === 'cached' ? { snapshot: cached } as ReturnType<typeof store.readCachedSnapshot> : null);
        vi.spyOn(store, 'readSearchSnapshot').mockReturnValue(null);
        const writeCache = vi.spyOn(store, 'writeSearchSnapshot').mockImplementation(() => undefined);
        api.users.threads.get.mockResolvedValue({ data: { historyId: 'history-1', messages: [{ id: 'fresh-message', payload: { mimeType: 'text/plain', body: { data: Buffer.from('Fresh full body').toString('base64url') } } }] } });
        const result = await searchThreads('invoice', { limit: 20 });
        expect(result.coverage).toBeUndefined();
        expect(result.threads.find((thread) => thread.threadId === 'cached')).toBe(cached);
        expect(api.users.threads.list).toHaveBeenCalledWith({ userId: 'me', q: 'invoice', maxResults: 20 });
        expect(api.users.threads.get).toHaveBeenCalledExactlyOnceWith({ userId: 'me', id: 'fresh', format: 'full' });
        expect(writeCache).toHaveBeenCalledWith('fresh', 'history-1', expect.objectContaining({ latest_email: 'Fresh full body' }), 'gmail');
    });
});

const dateRange = { startDate: '2026-01-01', endDate: '2026-02-01' };
const metadataOptions = { expectedAccountEmail: email, summaryOnly: true, limit: 1, dateRange };
function metadata(id: string) {
    return { data: { messages: [{ id: `message-${id}`, snippet: `Preview ${id}`, payload: { headers: [{ name: 'Subject', value: `Subject ${id}` }] } }] } };
}

describe('bounded native Gmail search continuation', () => {
    it('returns opaque continuation for one metadata page and exhausts only after the last page', async () => {
        api.users.threads.list.mockResolvedValueOnce({ data: { threads: [{ id: 'first' }], nextPageToken: 'gmail-page-2', resultSizeEstimate: 10000 } }).mockResolvedValueOnce({ data: { threads: [{ id: 'second' }] } });
        api.users.threads.get.mockImplementation(async ({ id }: { id: string }) => metadata(id));
        const cacheReads = vi.spyOn(store, 'readCachedSnapshot').mockImplementation(() => { throw new Error('No shared cache allowed'); });
        const searchCacheReads = vi.spyOn(store, 'readSearchSnapshot').mockImplementation(() => { throw new Error('No search cache allowed'); });
        const cacheWrites = vi.spyOn(store, 'writeSearchSnapshot').mockImplementation(() => undefined);
        const first = await searchThreads('invoice OR shipment', metadataOptions);
        expect(first.threads.map((thread) => thread.threadId)).toEqual(['first']);
        expect(first.nextContinuationToken).toEqual(expect.any(String));
        expect(first.nextContinuationToken).not.toContain('gmail-page-2');
        expect(first.coverage).toEqual({ scope: 'matching_threads', query: 'invoice OR shipment', dateRange, status: 'partial', listingExhausted: false, pagesFetched: 1, threadsListed: 1, threadsReturned: 1, failedThreads: 0 });
        expect(api.users.threads.list).toHaveBeenCalledExactlyOnceWith({ userId: 'me', q: '(invoice OR shipment) after:1767225599 before:1769904000', maxResults: 1 });
        expect(api.users.threads.get).toHaveBeenCalledOnce();
        const second = await searchThreads('invoice OR shipment', { ...metadataOptions, expectedAccountEmail: email.toUpperCase(), continuationToken: first.nextContinuationToken! });
        expect(api.users.threads.list.mock.calls[1][0]).toMatchObject({ pageToken: 'gmail-page-2', maxResults: 1 });
        expect(second.threads.map((thread) => thread.threadId)).toEqual(['second']);
        expect(second.nextContinuationToken).toBeNull();
        expect(second.coverage).toMatchObject({ status: 'exhausted', listingExhausted: true, pagesFetched: 2, threadsListed: 2, threadsReturned: 2, failedThreads: 0 });
        expect(api.users.getProfile).toHaveBeenCalledTimes(2);
        expect(cacheReads).not.toHaveBeenCalled();
        expect(searchCacheReads).not.toHaveBeenCalled();
        expect(cacheWrites).not.toHaveBeenCalled();
        expect(api.users.messages.attachments.get).not.toHaveBeenCalled();
        expect(JSON.stringify(second)).not.toContain('resultSizeEstimate');
    });

    it('does not promote earlier metadata gaps to exhausted coverage on a later successful page', async () => {
        api.users.threads.list.mockResolvedValueOnce({ data: { threads: [{ id: 'missing' }], nextPageToken: 'next' } }).mockResolvedValueOnce({ data: { threads: [{ id: 'readable' }] } });
        api.users.threads.get.mockRejectedValueOnce(new Error('Rate-limited; retry later')).mockResolvedValueOnce(metadata('readable'));
        const first = await searchThreads('invoice', metadataOptions);
        expect(first.coverage).toMatchObject({ status: 'partial', failedThreads: 1 });
        const last = await searchThreads('invoice', { ...metadataOptions, continuationToken: first.nextContinuationToken! });
        expect(last.coverage).toMatchObject({ status: 'partial', listingExhausted: true, failedThreads: 1, threadsListed: 2, threadsReturned: 1 });
        expect(last.error).toContain('results are incomplete');
        expect(last.nextContinuationToken).toBeNull();
    });

    it.each(['fetch_failure', 'unreadable_metadata'])('keeps a failed middle page partial after a successful final empty page: %s', async (failure) => {
        api.users.threads.list
            .mockResolvedValueOnce({ data: { threads: [{ id: 'first' }], nextPageToken: 'page-2' } })
            .mockResolvedValueOnce({ data: { threads: [{ id: 'middle' }], nextPageToken: 'page-3' } })
            .mockResolvedValueOnce({ data: { threads: [] } });
        api.users.threads.get.mockImplementation(async ({ id }: { id: string }) => {
            if (id === 'middle') {
                if (failure === 'fetch_failure') throw new Error('Gmail page metadata temporarily unavailable');
                return { data: { messages: [] } };
            }
            return metadata(id);
        });
        const first = await searchThreads('invoice', metadataOptions);
        const middle = await searchThreads('invoice', { ...metadataOptions, continuationToken: first.nextContinuationToken! });
        expect(middle).toMatchObject({ threads: [], coverage: { status: 'partial', listingExhausted: false, failedThreads: 1 } });
        expect(middle.nextContinuationToken).toEqual(expect.any(String));
        const last = await searchThreads('invoice', { ...metadataOptions, continuationToken: middle.nextContinuationToken! });
        expect(last).toMatchObject({
            threads: [], nextContinuationToken: null, error: expect.stringContaining('incomplete'),
            coverage: { status: 'partial', listingExhausted: true, pagesFetched: 3, threadsListed: 2, threadsReturned: 1, failedThreads: 1 },
        });
    });

    it('does not issue a skip-ahead cursor or exhausted coverage for a failed listing page', async () => {
        api.users.threads.list
            .mockResolvedValueOnce({ data: { threads: [], nextPageToken: 'page-2' } })
            .mockRejectedValueOnce(new Error('Gmail listing cooldown active'))
            .mockResolvedValueOnce({ data: { threads: [] } });
        const first = await searchThreads('invoice', metadataOptions);
        const failed = await searchThreads('invoice', { ...metadataOptions, continuationToken: first.nextContinuationToken! });
        expect(failed).toMatchObject({
            threads: [], nextContinuationToken: null, error: 'Gmail listing cooldown active',
            coverage: { status: 'partial', listingExhausted: false, pagesFetched: 1 },
        });
        const retried = await searchThreads('invoice', { ...metadataOptions, continuationToken: first.nextContinuationToken! });
        expect(api.users.threads.list.mock.calls.slice(1).map(([input]) => input.pageToken)).toEqual(['page-2', 'page-2']);
        expect(retried.coverage).toMatchObject({ status: 'exhausted', listingExhausted: true, pagesFetched: 2 });
    });

    it.each([
        { limit: 2 },
        { dateRange: { ...dateRange, startDate: '2026-01-02' } },
        { expectedAccountEmail: 'other@example.com' },
    ])('rejects continuation when request binding changes: %j', async (changed) => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [], nextPageToken: 'next' } });
        const first = await searchThreads('invoice', metadataOptions);
        api.users.threads.list.mockClear();
        api.users.getProfile.mockClear();
        const result = await searchThreads('invoice', { ...metadataOptions, ...changed, continuationToken: first.nextContinuationToken! });
        expect(result).toMatchObject({ threads: [], error: expect.stringContaining('continuation token'), coverage: { status: 'partial', listingExhausted: false } });
        expect(api.users.threads.list).not.toHaveBeenCalled();
        expect(api.users.getProfile).not.toHaveBeenCalled();
    });

    it('binds continuation to the full query, rejects tampering, and expires tokens', async () => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [], nextPageToken: 'next' } });
        const first = await searchThreads('invoice', metadataOptions);
        const token = first.nextContinuationToken!;
        api.users.threads.list.mockClear();
        for (const [query, continuationToken] of [['shipment', token], ['invoice', 'garbage'], ['invoice', `${token.slice(0, -2)}AA`]]) {
            const result = await searchThreads(query, { ...metadataOptions, continuationToken });
            expect(result.error).toContain('continuation token');
            expect(result.coverage?.status).toBe('partial');
        }
        const now = Date.now();
        vi.spyOn(Date, 'now').mockReturnValue(now + 30 * 60 * 1000 + 1);
        expect((await searchThreads('invoice', { ...metadataOptions, continuationToken: token })).error).toContain('expired');
        expect(api.users.threads.list).not.toHaveBeenCalled();
    });

    it('rechecks the live Gmail account on continuation even when the token account matches', async () => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [], nextPageToken: 'next' } });
        const first = await searchThreads('invoice', metadataOptions);
        api.users.threads.list.mockClear();
        api.users.getProfile.mockResolvedValue({ data: { emailAddress: 'changed@example.com' } });
        const result = await searchThreads('invoice', { ...metadataOptions, continuationToken: first.nextContinuationToken! });
        expect(result.error).toContain('account changed');
        expect(result.coverage).toMatchObject({ status: 'partial', listingExhausted: false });
        expect(api.users.threads.list).not.toHaveBeenCalled();
        expect(api.users.threads.get).not.toHaveBeenCalled();
    });

    it('requires account verification and rejects excessive bounds before listing', async () => {
        for (const options of [
            { ...metadataOptions, expectedAccountEmail: undefined },
            { ...metadataOptions, limit: 11 },
            { ...metadataOptions, limit: 0 },
            { ...metadataOptions, continuationToken: 'x'.repeat(8193) },
            { ...metadataOptions, dateRange: { startDate: '2026-01-01', endDate: '2027-01-03' } },
            { ...metadataOptions, dateRange: { startDate: '2026-02-30', endDate: '2026-03-02' } },
            { ...metadataOptions, dateRange: { startDate: '2026-01-01', endDate: '2026-01-01' } },
        ]) {
            const result = await searchThreads('invoice', options);
            expect(result.error).toBeTruthy();
            expect(result.coverage).toMatchObject({ status: 'partial', listingExhausted: false });
        }
        expect(api.users.threads.list).not.toHaveBeenCalled();
    });

    it('bounds provider over-return and treats unparseable metadata as gaps, never no-match success', async () => {
        api.users.threads.list.mockResolvedValue({ data: { threads: [{ id: 'empty' }, { id: 'not-fetched' }] } });
        api.users.threads.get.mockResolvedValue({ data: { messages: [] } });
        const result = await searchThreads('invoice', metadataOptions);
        expect(api.users.threads.get).toHaveBeenCalledOnce();
        expect(result).toMatchObject({ threads: [], nextContinuationToken: null, error: expect.stringContaining('incomplete'), coverage: { status: 'partial', listingExhausted: true, threadsListed: 2, threadsReturned: 0, failedThreads: 2 } });
    });

    it('reports an exhausted empty range only after a successful Gmail listing', async () => {
        const result = await searchThreads('invoice', metadataOptions);
        expect(result).toMatchObject({ threads: [], nextContinuationToken: null, coverage: { status: 'exhausted', listingExhausted: true, dateRange, pagesFetched: 1, threadsListed: 0 } });
        api.users.threads.list.mockRejectedValue(new Error('Gmail cooldown active. Retry after deadline.'));
        const failed = await searchThreads('invoice', metadataOptions);
        expect(failed).toMatchObject({ threads: [], nextContinuationToken: null, error: expect.stringContaining('cooldown'), coverage: { status: 'partial', listingExhausted: false, pagesFetched: 0 } });
    });
});
