import { describe, expect, it } from 'vitest';
import type { EmailThreadSnapshot } from '../../../knowledge/email/store.js';
import { gmailSearchContext, gmailThreadContext } from './gmail-context.js';
import { partialGmailSearchCoverage } from '../../../knowledge/gmail-search.js';

function thread(count = 1): EmailThreadSnapshot {
    return {
        threadId: 'thread-1',
        threadUrl: 'https://mail.google.com/#all/thread-1',
        subject: 'Purchase request',
        from: 'sender@example.com',
        to: 'owner@example.com',
        preview: 'Please confirm delivery.',
        latest_email: 'Please confirm delivery.',
        messages: Array.from({ length: count }, (_, i) => ({
            id: `message-${i}`,
            from: 'sender@example.com',
            to: 'owner@example.com',
            subject: 'Purchase request',
            messageIdHeader: `<message-${i}@example.com>`,
            body: `Message ${i}`,
            bodyHtml: `<p>Message ${i}</p>`,
        })),
    };
}

describe('bounded Gmail model context', () => {
    it('returns search previews without message bodies, HTML, drafts, attachments, or duplicated text', () => {
        const source = thread(20);
        source.latest_email = 'latest'.repeat(100000);
        source.past_summary = 'history'.repeat(100000);
        source.gmail_draft = 'unsent'.repeat(100000);
        source.messages[0].bodyHtml = `<img src="data:image/png;base64,${'A'.repeat(2000000)}">`;
        const result = gmailSearchContext({ threads: Array(20).fill(source) });
        expect(result.threads).toHaveLength(10);
        expect(result.threads[0]).toMatchObject({ threadId: 'thread-1', latestMessageId: 'message-19', messageCount: 20, preview: 'Please confirm delivery.' });
        const serialized = JSON.stringify(result);
        expect(serialized.length).toBeLessThan(5000);
        for (const field of ['bodyHtml', 'latest_email', 'past_summary', 'gmail_draft', 'data:image', 'messages']) expect(serialized).not.toContain(`"${field}`);
        expect(source.messages[0].bodyHtml.length).toBeGreaterThan(2000000);
    });

    it('preserves continuation and coverage without inferring exhausted from an empty page', () => {
        const coverage = { ...partialGmailSearchCoverage(), query: 'invoice', pagesFetched: 1 };
        expect(gmailSearchContext({ threads: [], nextContinuationToken: 'opaque-token', coverage })).toMatchObject({ threads: [], nextContinuationToken: 'opaque-token', coverage: { status: 'partial', listingExhausted: false } });
        const exhausted = { ...coverage, status: 'exhausted' as const, listingExhausted: true };
        expect(gmailSearchContext({ threads: [], nextContinuationToken: null, coverage: exhausted }).coverage.status).toBe('exhausted');
        expect(gmailSearchContext({ threads: [], coverage: exhausted, error: 'Fetch failed' }).coverage.status).toBe('partial');
        expect(gmailSearchContext({ threads: Array(11).fill(thread()), coverage: exhausted }).coverage.status).toBe('partial');
        expect(gmailSearchContext({ threads: [], coverage: exhausted, nextContinuationToken: 'x'.repeat(8193) })).toMatchObject({ nextContinuationToken: null, coverage: { status: 'partial' } });
        expect(gmailSearchContext({ threads: [] }).coverage).toMatchObject({ status: 'partial', listingExhausted: false });
    });

    it('bounds fallback previews and removes embedded data URLs', () => {
        const source = thread();
        source.preview = undefined;
        source.latest_email = `Before data:image/png;base64,${'A'.repeat(100000)} After ${'x'.repeat(10000)}`;
        const result = gmailSearchContext({ threads: [source] });
        expect(result.threads[0].preview.length).toBeLessThanOrEqual(300);
        expect(result.threads[0].preview).toContain('Before [embedded data omitted] After');
        expect(JSON.stringify(result)).not.toContain('AAAA');
    });

    it('returns the latest three messages with stable older-page offsets and exact reply headers', () => {
        const source = thread(7);
        const first = gmailThreadContext({ thread: source });
        expect(first.thread?.messages.map((message) => message.id)).toEqual(['message-4', 'message-5', 'message-6']);
        expect(first.thread).toMatchObject({ totalMessages: 7, messageOffset: 0, nextMessageOffset: 3 });
        expect(first.thread?.messages[2]).toMatchObject({ to: 'owner@example.com', messageIdHeader: '<message-6@example.com>' });
        const second = gmailThreadContext({ thread: source }, { messageOffset: 3 });
        expect(second.thread?.messages.map((message) => message.id)).toEqual(['message-1', 'message-2', 'message-3']);
        expect(second.thread?.nextMessageOffset).toBe(6);
        const last = gmailThreadContext({ thread: source }, { messageOffset: 6 });
        expect(last.thread?.messages.map((message) => message.id)).toEqual(['message-0']);
        expect(last.thread?.nextMessageOffset).toBeNull();
    });

    it('pages a large message body without losing text or duplicating HTML', () => {
        const source = thread();
        const body = 'x'.repeat(8000) + 'y'.repeat(8000) + 'Last page';
        source.messages[0].body = body;
        source.messages[0].bodyHtml = 'HTML'.repeat(1000000);
        const pages = [0, 8000, 16000].map((bodyOffset) => gmailThreadContext({ thread: source }, { messageId: 'message-0', bodyOffset }));
        expect(pages.map((page) => page.thread?.messages[0].body).join('')).toBe(body);
        expect(pages[0].thread?.messages[0]).toMatchObject({ bodyOffset: 0, nextBodyOffset: 8000, totalBodyChars: body.length });
        expect(pages[2].thread?.messages[0].nextBodyOffset).toBeNull();
        for (const page of pages) {
            expect(JSON.stringify(page).length).toBeLessThan(9000);
            expect(JSON.stringify(page)).not.toContain('bodyHtml');
        }
    });

    it('strips inline binary data from body text and excludes attachments', () => {
        const source = thread();
        source.messages[0].body = `Before data:image/png;base64,${'A'.repeat(2000000)} After`;
        source.messages[0].attachments = [{ filename: 'photo.png', savedPath: 'attachments/photo.png' }];
        const result = gmailThreadContext({ thread: source });
        expect(result.thread?.messages[0].body).toBe('Before [embedded data omitted] After');
        expect(JSON.stringify(result)).not.toContain('attachments');
        expect(JSON.stringify(result)).not.toContain('data:image');
    });

    it('omits oversized headers explicitly rather than silently truncating recipients or reply IDs', () => {
        const source = thread();
        source.messages[0].to = 'a'.repeat(100000);
        source.messages[0].messageIdHeader = 'b'.repeat(100000);
        const result = gmailThreadContext({ thread: source });
        expect(result.thread?.messages[0].to).toBeUndefined();
        expect(result.thread?.messages[0].messageIdHeader).toBeUndefined();
        expect(result.thread?.messages[0].omittedFields).toEqual(['to', 'messageIdHeader']);
        expect(JSON.stringify(result).length).toBeLessThan(1000);
    });

    it('preserves failures and reports missing messages or invalid continuation offsets explicitly', () => {
        expect(gmailSearchContext({ threads: [], error: 'Disconnected' })).toMatchObject({ threads: [], error: 'Disconnected', nextContinuationToken: null, coverage: { status: 'partial', listingExhausted: false } });
        expect(gmailThreadContext({ error: 'Disconnected' })).toEqual({ error: 'Disconnected' });
        expect(gmailThreadContext({ thread: thread() }, { messageId: 'missing' })).toMatchObject({ error: expect.stringContaining('No messages match') });
        expect(gmailThreadContext({ thread: thread() }, { messageOffset: 1 })).toMatchObject({ error: expect.stringContaining('No messages match') });
        expect(gmailThreadContext({ thread: thread() }, { messageId: 'message-0', bodyOffset: 100 })).toMatchObject({ error: expect.stringContaining('past the end') });
    });
});
