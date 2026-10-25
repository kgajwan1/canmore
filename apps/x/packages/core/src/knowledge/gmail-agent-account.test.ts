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
        messages: { list: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };
        threads: { get: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> };
        drafts: { create: ReturnType<typeof vi.fn> };
    };
};

beforeEach(() => {
    api = { users: {
        getProfile: vi.fn().mockResolvedValue({ data: { emailAddress: email } }),
        messages: { list: vi.fn().mockResolvedValue({ data: { messages: [] } }), send: vi.fn().mockResolvedValue({ data: { id: 'sent-message' } }) },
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

    it('preserves legacy search behavior when no expected account is supplied', async () => {
        expect(await searchThreads('invoice')).toEqual({ threads: [] });
        expect(api.users.getProfile).not.toHaveBeenCalled();
        expect(api.users.threads.list).toHaveBeenCalledOnce();
    });
});
