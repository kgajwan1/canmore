import type { EmailThreadSnapshot } from '../../../knowledge/email/store.js';
import { GMAIL_SEARCH_PAGE_LIMIT, GMAIL_SEARCH_TOKEN_LIMIT, partialGmailSearchCoverage, type GmailSearchResult } from '../../../knowledge/gmail-search.js';

const SEARCH_LIMIT = GMAIL_SEARCH_PAGE_LIMIT;
const MESSAGES_PER_PAGE = 3;
const BODY_CHARS = 8000;
const HEADER_CHARS = 2000;

function plainText(value: string): string {
    return value.replace(/\bdata:[^,\s"'<>]*,[^\s"'<>)]*/gi, '[embedded data omitted]');
}

function headers<T extends Record<string, string | undefined>>(values: T) {
    const result: Partial<Record<keyof T, string>> = {};
    const omittedFields: string[] = [];
    for (const [name, value] of Object.entries(values)) {
        if (value === undefined) continue;
        if (value.length > HEADER_CHARS || /\bdata:/i.test(value)) {
            omittedFields.push(name);
        } else {
            result[name as keyof T] = value;
        }
    }
    return { ...result, ...(omittedFields.length ? { omittedFields } : {}) };
}

export function gmailSearchContext(result: GmailSearchResult) {
    const token = result.nextContinuationToken;
    const invalidToken = typeof token === 'string' && (!token.length || token.length > GMAIL_SEARCH_TOKEN_LIMIT);
    const coverage = result.coverage ?? partialGmailSearchCoverage();
    return {
        nextContinuationToken: invalidToken ? null : token ?? null,
        coverage: {
            ...coverage,
            status: result.error || invalidToken || result.threads.length > SEARCH_LIMIT || token || !coverage.listingExhausted || coverage.failedThreads > 0 ? 'partial' as const : coverage.status,
        },
        threads: result.threads.slice(0, SEARCH_LIMIT).map((thread) => ({
            ...headers({ threadId: thread.threadId, subject: thread.subject, from: thread.from, to: thread.to, date: thread.date, latestMessageId: thread.messages.at(-1)?.id }),
            preview: plainText(thread.preview ?? thread.latest_email ?? '').slice(0, 300),
            messageCount: thread.messages.length,
        })),
        ...(result.error ? { error: result.error.slice(0, HEADER_CHARS) } : {}),
    };
}

export interface GmailReadPage {
    messageId?: string;
    messageOffset?: number;
    bodyOffset?: number;
}

export function gmailThreadContext(result: { thread?: EmailThreadSnapshot; error?: string }, page: GmailReadPage = {}) {
    if (!result.thread) return { error: (result.error ?? 'The Gmail thread could not be read.').slice(0, HEADER_CHARS) };
    const thread = result.thread;
    const offset = page.messageOffset ?? 0;
    const end = Math.max(0, thread.messages.length - offset);
    const selected = page.messageId
        ? thread.messages.filter((message) => message.id === page.messageId).slice(0, 1)
        : thread.messages.slice(Math.max(0, end - MESSAGES_PER_PAGE), end);
    if (!selected.length) return { error: 'No messages match this thread page or message ID. Use a message ID or page offset returned by Gmail.' };
    const bodyOffset = page.bodyOffset ?? 0;
    if (page.messageId && bodyOffset > plainText(selected[0].body ?? '').length) {
        return { error: 'The body offset is past the end of this message. Use an offset returned by Gmail.' };
    }
    return {
        thread: {
            ...headers({ threadId: thread.threadId, subject: thread.subject }),
            totalMessages: thread.messages.length,
            messageOffset: page.messageId ? undefined : offset,
            nextMessageOffset: !page.messageId && end > selected.length ? offset + selected.length : null,
            messages: selected.map((message) => {
                const body = plainText(message.body ?? '');
                const next = bodyOffset + BODY_CHARS;
                return {
                    ...headers({ id: message.id, from: message.from, to: message.to, cc: message.cc, date: message.date, subject: message.subject, messageIdHeader: message.messageIdHeader, inReplyToHeader: message.inReplyToHeader, referencesHeader: message.referencesHeader }),
                    body: body.slice(bodyOffset, next),
                    bodyOffset,
                    totalBodyChars: body.length,
                    nextBodyOffset: next < body.length ? next : null,
                };
            }),
        },
    };
}
