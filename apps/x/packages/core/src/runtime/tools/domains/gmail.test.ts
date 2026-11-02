import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as gmail from '../../../knowledge/sync_gmail.js';
import { InMemoryAbortRegistry } from '../../turns/abort-registry.js';
import { RealPermissionChecker } from '../../turns/bridges/real-permission-checker.js';
import type { ToolContext } from '../exec-tool.js';
import { gmailTools } from './gmail.js';

const email = 'owner@example.com';
const message = { accountEmail: email, to: 'recipient@example.com', subject: 'Review', bodyText: 'Please review this.' };
function context(signal = new AbortController().signal): ToolContext {
    return { runId: 'turn-mail', sessionId: 'mail-session', toolCallId: 'tool-mail', signal, abortRegistry: new InMemoryAbortRegistry(), publish: async () => undefined };
}

beforeEach(() => {
    vi.spyOn(gmail, 'getConnectionStatus').mockResolvedValue({ connected: true, hasRequiredScope: true, missingScopes: [], email });
    vi.spyOn(gmail, 'searchThreads').mockResolvedValue({ threads: [] });
    vi.spyOn(gmail, 'readThread').mockResolvedValue({ error: 'Thread no longer exists.' });
    vi.spyOn(gmail, 'saveThreadDraft').mockResolvedValue({ draftId: 'draft-1' });
    vi.spyOn(gmail, 'sendThreadReply').mockResolvedValue({ messageId: 'message-1' });
});
afterEach(() => vi.restoreAllMocks());

describe('native Gmail tools', () => {
    it('exposes only search, read, draft, and a separately gated send', () => {
        expect(Object.keys(gmailTools)).toEqual(['gmail_search_mail', 'gmail_read_thread', 'gmail_save_draft', 'gmail_send_mail']);
        expect(gmailTools.gmail_search_mail.permission).toBe('none');
        expect(gmailTools.gmail_read_thread.permission).toBe('none');
        expect(gmailTools.gmail_save_draft.permission).toBe('none');
        expect(gmailTools.gmail_send_mail.permission).toBe('prompt');
    });

    it('searches the verified account with a bounded result limit', async () => {
        await expect(gmailTools.gmail_search_mail.execute({ accountEmail: email.toUpperCase(), query: 'from:supplier@example.com' }, context())).resolves.toMatchObject({ threads: [], nextContinuationToken: null, coverage: { status: 'partial', listingExhausted: false } });
        expect(gmail.searchThreads).toHaveBeenCalledExactlyOnceWith('from:supplier@example.com', { limit: 5, expectedAccountEmail: email.toUpperCase(), summaryOnly: true });
        expect(gmailTools.gmail_search_mail.inputSchema.safeParse({ accountEmail: email, query: 'invoice', limit: 11 }).success).toBe(false);
    });

    it('passes bounded date-range continuations through the shared native provider without a second connector', async () => {
        const dateRange = { startDate: '2026-01-01', endDate: '2026-02-01' };
        const coverage = { scope: 'matching_threads' as const, query: 'invoice', dateRange, status: 'partial' as const, listingExhausted: false, pagesFetched: 2, threadsListed: 10, threadsReturned: 10, failedThreads: 0 };
        vi.mocked(gmail.searchThreads).mockResolvedValue({ threads: [], nextContinuationToken: 'next-opaque-token', coverage });
        const result = await gmailTools.gmail_search_mail.execute({ accountEmail: email, query: 'invoice', dateRange, limit: 5, continuationToken: 'opaque-token' }, context());
        expect(gmail.searchThreads).toHaveBeenCalledExactlyOnceWith('invoice', { expectedAccountEmail: email, summaryOnly: true, limit: 5, dateRange, continuationToken: 'opaque-token' });
        expect(result).toMatchObject({ nextContinuationToken: 'next-opaque-token', coverage });
    });

    it('validates continuation and UTC date-range bounds at the tool boundary', () => {
        const schema = gmailTools.gmail_search_mail.inputSchema;
        const base = { accountEmail: email, query: 'invoice' };
        expect(schema.safeParse({ ...base, dateRange: { startDate: '2024-01-01', endDate: '2025-01-01' }, continuationToken: 'opaque' }).success).toBe(true);
        for (const dateRange of [
            { startDate: '2026-02-29', endDate: '2026-03-02' },
            { startDate: '2026-02-01', endDate: '2026-01-01' },
            { startDate: '2026-01-01', endDate: '2026-01-01' },
            { startDate: '2026-01-01', endDate: '2027-01-03' },
            { startDate: '2026-01-01' },
            { startDate: '2026-01-01T00:00:00Z', endDate: '2026-02-01' },
        ]) expect(schema.safeParse({ ...base, dateRange }).success).toBe(false);
        expect(schema.safeParse({ ...base, continuationToken: '' }).success).toBe(false);
        expect(schema.safeParse({ ...base, continuationToken: 'x'.repeat(8193) }).success).toBe(false);
        expect(schema.safeParse({ ...base, pageToken: 'raw-gmail-token' }).success).toBe(false);
    });

    it('reads a fresh thread and preserves provider failures', async () => {
        await expect(gmailTools.gmail_read_thread.execute({ accountEmail: email, threadId: 'thread-1' }, context())).resolves.toEqual({ error: 'Thread no longer exists.' });
        expect(gmail.readThread).toHaveBeenCalledExactlyOnceWith('thread-1', email, { includeBodyHtml: false });
    });

    it('projects search results and thread reads into bounded model context', async () => {
        const thread = { threadId: 'thread-1', threadUrl: 'https://mail.google.com/#all/thread-1', latest_email: 'body'.repeat(100000), messages: [{ id: 'message-1', body: 'body'.repeat(100000), bodyHtml: '<html>'.repeat(1000000) }] };
        vi.mocked(gmail.searchThreads).mockResolvedValue({ threads: [thread] });
        vi.mocked(gmail.readThread).mockResolvedValue({ thread });
        const search = await gmailTools.gmail_search_mail.execute({ accountEmail: email, query: 'in:inbox', limit: 1 }, context());
        expect(JSON.stringify(search).length).toBeLessThan(1000);
        expect(search).toMatchObject({ threads: [{ threadId: 'thread-1', latestMessageId: 'message-1' }] });
        const read = await gmailTools.gmail_read_thread.execute({ accountEmail: email, threadId: 'thread-1', messageId: 'message-1', bodyOffset: 8000 }, context());
        expect(JSON.stringify(read).length).toBeLessThan(10000);
        expect(read).toMatchObject({ thread: { messages: [{ id: 'message-1', bodyOffset: 8000, nextBodyOffset: 16000 }] } });
        expect(JSON.stringify(read)).not.toContain('bodyHtml');
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it('validates thread/body pagination instead of allowing ambiguous or negative offsets', () => {
        const schema = gmailTools.gmail_read_thread.inputSchema;
        const input = { accountEmail: email, threadId: 'thread-1' };
        expect(schema.safeParse(input).success).toBe(true);
        expect(schema.safeParse({ ...input, messageOffset: 3 }).success).toBe(true);
        expect(schema.safeParse({ ...input, messageId: 'message-1', bodyOffset: 8000 }).success).toBe(true);
        expect(schema.safeParse({ ...input, bodyOffset: 8000 }).success).toBe(false);
        expect(schema.safeParse({ ...input, messageOffset: -1 }).success).toBe(false);
        expect(schema.safeParse({ ...input, messageId: 'message-1', bodyOffset: -1 }).success).toBe(false);
    });

    it('prepares a draft without sending and does not pass account identity into message headers', async () => {
        await expect(gmailTools.gmail_save_draft.execute({ ...message, draftId: 'draft-1' }, context())).resolves.toEqual({ draftId: 'draft-1' });
        expect(gmail.saveThreadDraft).toHaveBeenCalledExactlyOnceWith({ to: message.to, subject: message.subject, bodyText: message.bodyText, bodyHtml: '', expectedAccountEmail: email, draftId: 'draft-1' });
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it('forwards the approved send payload to the native Gmail API', async () => {
        await expect(gmailTools.gmail_send_mail.execute(message, context())).resolves.toEqual({ messageId: 'message-1' });
        expect(gmail.sendThreadReply).toHaveBeenCalledExactlyOnceWith({ to: message.to, subject: message.subject, bodyText: message.bodyText, bodyHtml: '', expectedAccountEmail: email });
    });

    it('requires a new permission decision for each send tool call', async () => {
        const checker = new RealPermissionChecker();
        for (const toolCallId of ['send-1', 'send-2']) {
            expect(await checker.check({ turnId: 'turn-mail', toolCallId, toolId: 'builtin:gmail_send_mail', toolName: 'gmail_send_mail', input: message })).toEqual({ required: true, request: { kind: 'tool', toolId: 'builtin:gmail_send_mail', toolName: 'gmail_send_mail' } });
        }
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it.each(['gmail_search_mail', 'gmail_read_thread', 'gmail_save_draft', 'gmail_send_mail'])('rejects %s if the mailbox account changed', async (name) => {
        vi.mocked(gmail.getConnectionStatus).mockResolvedValue({ connected: true, hasRequiredScope: true, missingScopes: [], email: 'different@example.com' });
        await expect(gmailTools[name].execute({ ...message, query: 'invoice', threadId: 'thread-1' }, context())).resolves.toMatchObject({ error: expect.stringContaining('account changed') });
        expect(gmail.searchThreads).not.toHaveBeenCalled();
        expect(gmail.readThread).not.toHaveBeenCalled();
        expect(gmail.saveThreadDraft).not.toHaveBeenCalled();
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it.each([
        { connected: false, hasRequiredScope: false, missingScopes: [], email: null },
        { connected: true, hasRequiredScope: false, missingScopes: ['gmail.modify'], email },
    ])('fails closed when Gmail is disconnected or needs authorization', async (status) => {
        vi.mocked(gmail.getConnectionStatus).mockResolvedValue(status);
        await expect(gmailTools.gmail_send_mail.execute(message, context())).resolves.toMatchObject({ error: expect.stringContaining('reconnect Gmail') });
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it('reports verification throttling instead of asking for reconnection or attempting another Gmail call', async () => {
        const error = 'Gmail is temporarily rate-limited. Mailbox reads are paused; reconnecting is not required.';
        vi.mocked(gmail.getConnectionStatus).mockResolvedValue({ connected: true, hasRequiredScope: true, missingScopes: [], email: null, error });
        await expect(gmailTools.gmail_send_mail.execute(message, context())).resolves.toEqual({ error });
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
        expect(gmail.searchThreads).not.toHaveBeenCalled();
    });

    it('does not execute mail operations outside an active session', async () => {
        await expect(gmailTools.gmail_send_mail.execute(message)).resolves.toMatchObject({ error: expect.stringContaining('Open Ask Mail') });
        expect(gmail.getConnectionStatus).not.toHaveBeenCalled();
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it('does not send if cancellation arrives during the account check', async () => {
        const controller = new AbortController();
        vi.mocked(gmail.getConnectionStatus).mockImplementation(async () => {
            controller.abort();
            return { connected: true, hasRequiredScope: true, missingScopes: [], email };
        });
        await gmailTools.gmail_send_mail.execute(message, context(controller.signal));
        expect(gmail.sendThreadReply).not.toHaveBeenCalled();
    });

    it('does not automatically retry an uncertain send failure', async () => {
        vi.mocked(gmail.sendThreadReply).mockResolvedValue({ error: 'Connection lost; delivery is uncertain.' });
        await expect(gmailTools.gmail_send_mail.execute(message, context())).resolves.toMatchObject({ error: expect.stringContaining('delivery is uncertain') });
        expect(gmail.sendThreadReply).toHaveBeenCalledOnce();
    });

    it('validates recipients, headers, and email body before a send', () => {
        const schema = gmailTools.gmail_send_mail.inputSchema;
        expect(schema.safeParse(message).success).toBe(true);
        for (const field of ['to', 'cc', 'bcc', 'subject', 'inReplyTo', 'references']) {
            expect(schema.safeParse({ ...message, [field]: 'header\r\nBcc: injected@example.com' }).success).toBe(false);
        }
        expect(schema.safeParse({ ...message, to: '' }).success).toBe(false);
        expect(schema.safeParse({ ...message, bodyText: '' }).success).toBe(false);
        expect(schema.safeParse({ ...message, attachments: [] }).success).toBe(false);
    });
});
