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
        await expect(searchThreads('in:anywhere', { expectedAccountEmail: email, summaryOnly: true })).resolves.toEqual({ threads: [], error });
        expect(api.users.threads.get).not.toHaveBeenCalled();
    });

    it('preserves legacy search behavior when no expected account is supplied', async () => {
        expect(await searchThreads('invoice')).toEqual({ threads: [] });
        expect(api.users.getProfile).not.toHaveBeenCalled();
        expect(api.users.threads.list).toHaveBeenCalledOnce();
    });
});
