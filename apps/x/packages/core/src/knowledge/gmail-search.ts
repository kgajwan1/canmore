import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { SearchResult } from './email/provider.js';

const DAY_MS = 86400000;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const tokenKey = randomBytes(32);
export const GMAIL_SEARCH_PAGE_LIMIT = 10;
export const GMAIL_SEARCH_TOKEN_LIMIT = 8192;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid YYYY-MM-DD date.');

export const gmailSearchDateRangeSchema = z.object({
    startDate: date,
    endDate: date,
}).strict().refine(({ startDate, endDate }) => {
    const days = (Date.parse(endDate) - Date.parse(startDate)) / DAY_MS;
    return days > 0 && days <= 366;
}, 'Use an inclusive startDate and exclusive endDate, at most 366 days apart (UTC).');

export const gmailSearchPageSchema = z.object({
    query: z.string().trim().min(1).max(1000),
    limit: z.number().int().min(1).max(GMAIL_SEARCH_PAGE_LIMIT).default(5),
    dateRange: gmailSearchDateRangeSchema.optional(),
    continuationToken: z.string().min(1).max(GMAIL_SEARCH_TOKEN_LIMIT).optional(),
}).strict();

export type GmailSearchPageInput = z.input<typeof gmailSearchPageSchema>;
export type GmailSearchDateRange = z.infer<typeof gmailSearchDateRangeSchema>;
export interface GmailSearchCoverage {
    scope: 'matching_threads';
    query: string | null;
    dateRange: GmailSearchDateRange | null;
    status: 'partial' | 'exhausted';
    listingExhausted: boolean;
    pagesFetched: number;
    threadsListed: number;
    threadsReturned: number;
    failedThreads: number;
}
export interface GmailSearchResult extends SearchResult {
    nextContinuationToken?: string | null;
    coverage?: GmailSearchCoverage;
}

const counter = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const tokenStateSchema = z.object({
    version: z.literal(1),
    binding: z.string().length(64),
    pageToken: z.string().min(1).max(2048),
    expiresAt: counter,
    pagesFetched: counter,
    threadsListed: counter,
    threadsReturned: counter,
    failedThreads: counter,
}).strict();
export type GmailSearchTokenState = z.infer<typeof tokenStateSchema>;

export function partialGmailSearchCoverage(): GmailSearchCoverage {
    return {
        scope: 'matching_threads', query: null, dateRange: null, status: 'partial', listingExhausted: false,
        pagesFetched: 0, threadsListed: 0, threadsReturned: 0, failedThreads: 0,
    };
}

export function prepareGmailSearch(input: GmailSearchPageInput, accountEmail: string) {
    const request = gmailSearchPageSchema.parse(input);
    const account = z.email().parse(accountEmail.trim().toLowerCase());
    const binding = createHash('sha256').update(JSON.stringify({
        account, query: request.query, limit: request.limit, dateRange: request.dateRange ?? null,
    })).digest('hex');
    let state: GmailSearchTokenState = {
        version: 1, binding, pageToken: '', expiresAt: Date.now() + TOKEN_TTL_MS,
        pagesFetched: 0, threadsListed: 0, threadsReturned: 0, failedThreads: 0,
    };
    if (request.continuationToken) {
        try {
            const [payload, signature, extra] = request.continuationToken.split('.');
            if (!payload || !signature || extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(signature)) throw new Error();
            const expected = createHmac('sha256', tokenKey).update(payload).digest();
            const supplied = Buffer.from(signature, 'base64url');
            if (supplied.length !== expected.length || supplied.toString('base64url') !== signature || !timingSafeEqual(supplied, expected)) throw new Error();
            state = tokenStateSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
            if (state.binding !== binding || state.expiresAt <= Date.now()) throw new Error();
        } catch {
            throw new Error('Invalid or expired Gmail continuation token. Use the same account, query, dateRange, and limit, or start a new search.');
        }
    }
    const range = request.dateRange;
    // 2026-11-01 Task 6A: epoch bounds avoid Gmail's Pacific-time date interpretation; after is exclusive.
    const gmailQuery = range
        ? `(${request.query}) after:${Date.parse(range.startDate) / 1000 - 1} before:${Date.parse(range.endDate) / 1000}`
        : request.query;
    const coverage: GmailSearchCoverage = {
        ...partialGmailSearchCoverage(), query: request.query, dateRange: range ?? null,
        pagesFetched: state.pagesFetched, threadsListed: state.threadsListed,
        threadsReturned: state.threadsReturned, failedThreads: state.failedThreads,
    };
    return { request, state, gmailQuery, coverage };
}

export function gmailSearchContinuation(state: GmailSearchTokenState, pageToken: string, coverage: GmailSearchCoverage): string {
    const next = tokenStateSchema.parse({
        ...state, pageToken, pagesFetched: coverage.pagesFetched, threadsListed: coverage.threadsListed,
        threadsReturned: coverage.threadsReturned, failedThreads: coverage.failedThreads,
    });
    const payload = Buffer.from(JSON.stringify(next)).toString('base64url');
    const signature = createHmac('sha256', tokenKey).update(payload).digest('base64url');
    const token = `${payload}.${signature}`;
    if (token.length > GMAIL_SEARCH_TOKEN_LIMIT) throw new Error('The Gmail continuation token exceeds the supported size.');
    return token;
}
