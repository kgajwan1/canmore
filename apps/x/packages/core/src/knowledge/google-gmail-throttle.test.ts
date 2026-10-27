import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OAuthTokens } from '../auth/types.js';

let workDir: string;
let tokens: OAuthTokens;
let requestEvents: Record<string, unknown>[];

beforeEach(() => {
    vi.resetModules();
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-transport-test-'));
    tokens = { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'Bearer', scopes: ['https://www.googleapis.com/auth/gmail.modify'] };
    requestEvents = [];
    vi.doMock('../services/service_logger.js', () => ({ serviceLogger: { log: vi.fn(async (event: Record<string, unknown>) => { requestEvents.push(event); }) } }));
    vi.doMock('../config/config.js', () => ({ WorkDir: workDir }));
    vi.doMock('../di/container.js', () => ({ default: { resolve: () => ({ read: async () => ({ tokens, mode: 'rowboat' }) }) } }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
    vi.doUnmock('../services/service_logger.js');
    vi.doUnmock('../config/config.js');
    vi.doUnmock('../di/container.js');
    vi.restoreAllMocks();
    vi.resetModules();
    fs.rmSync(workDir, { recursive: true, force: true });
});

const limitedFetch = () => vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ error: { message: 'User-rate limit exceeded', errors: [{ reason: 'userRateLimitExceeded' }] } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '120' } }));
const successfulFetch = () => vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ emailAddress: 'owner@example.com' }), { headers: { 'content-type': 'application/json' } }));

async function client() {
    const { GoogleClientFactory } = await import('./google-client-factory.js');
    const auth = await GoogleClientFactory.getClient();
    if (!auth) throw new Error('Test authorization was not created.');
    return { factory: GoogleClientFactory, gmail: GoogleClientFactory.gmailClient(auth) };
}

describe('central Gmail transport throttling', () => {
    it('stops a burst after the first throttle instead of letting queued profile reads hit Gmail', async () => {
        const { gmail } = await client();
        const transport = limitedFetch();
        const results = await Promise.allSettled(Array.from({ length: 6 }, () => gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })));
        expect(results.every((result) => result.status === 'rejected')).toBe(true);
        expect(transport).toHaveBeenCalledOnce();
        const states = fs.readdirSync(path.join(workDir, 'cache', 'gmail-cooldowns'));
        expect(states).toHaveLength(1);
        const saved = fs.readFileSync(path.join(workDir, 'cache', 'gmail-cooldowns', states[0]), 'utf8');
        expect(Object.keys(JSON.parse(saved))).toEqual(['until', 'source']);
        expect(saved).not.toContain('test-access');
        expect(saved).not.toContain('test-refresh');
        expect(requestEvents).toHaveLength(6);
        expect(requestEvents.filter((event) => event.networkAttempted)).toHaveLength(1);
        expect(requestEvents.find((event) => event.httpStatus === 429)).toMatchObject({ retryReason: 'google_rate_limit', providerReason: 'userRateLimitExceeded', operation: 'profile.get' });
        const blocked = requestEvents.filter((event) => !event.networkAttempted);
        expect(blocked).toHaveLength(5);
        for (const event of blocked) expect(event).toMatchObject({ httpStatus: null, retryReason: 'local_limiter_block', retryAfter: requestEvents[0].retryAfter });
    });

    it('shares admission across separately constructed SDK clients and survives client-cache resets', async () => {
        const { factory, gmail } = await client();
        const transport = limitedFetch();
        await expect(gmail.users.threads.list({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('User-rate limit exceeded');
        factory.clearCache();
        const restarted = await client();
        await expect(restarted.gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('Mailbox reads are paused');
        expect(transport).toHaveBeenCalledOnce();
    });

    it('does not evade a shared cooldown when only the access token refreshes', async () => {
        const { gmail } = await client();
        const transport = limitedFetch();
        await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('User-rate limit exceeded');
        tokens = { ...tokens, access_token: 'refreshed-access' };
        const refreshed = await client();
        await expect(refreshed.gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('Mailbox reads are paused');
        expect(transport).toHaveBeenCalledOnce();
    });

    it('does not apply the previous credential grant cooldown to a different account connection', async () => {
        const { gmail } = await client();
        const limited = limitedFetch();
        await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: limited })).rejects.toThrow('User-rate limit exceeded');
        tokens = { ...tokens, access_token: 'different-access', refresh_token: 'different-refresh' };
        const other = await client();
        const successful = successfulFetch();
        await expect(other.gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: successful })).resolves.toMatchObject({ data: { emailAddress: 'owner@example.com' } });
        expect(successful).toHaveBeenCalledOnce();
    });

    it('logs every successful read with its caller context without leaking query values or mailbox identifiers', async () => {
        const { gmail } = await client();
        const { withGmailCaller } = await import('./gmail-request-log.js');
        const transport = successfulFetch();
        await withGmailCaller({ callerCategory: 'chat_read_view', runId: 'turn-1', toolCallId: 'tool-1', sessionId: 'session-1' }, () => gmail.users.threads.list({ userId: 'me', q: 'private-query-value', maxResults: 1 }, { fetchImplementation: transport }));
        await withGmailCaller({ callerCategory: 'profile_check' }, () => gmail.users.getProfile({ userId: 'private-account-id' }, { fetchImplementation: transport }));
        expect(requestEvents).toHaveLength(2);
        expect(requestEvents[0]).toMatchObject({ callerCategory: 'chat_read_view', operation: 'threads.search', runId: 'turn-1', toolCallId: 'tool-1', sessionId: 'session-1', httpStatus: 200, networkAttempted: true, retryReason: 'none' });
        expect(requestEvents[1]).toMatchObject({ callerCategory: 'profile_check', operation: 'profile.get', httpStatus: 200, retryReason: 'none' });
        const serialized = JSON.stringify(requestEvents);
        for (const privateValue of ['test-access', 'test-refresh', 'private-query-value', 'private-account-id', 'owner@example.com']) expect(serialized).not.toContain(privateValue);
    });

    it('does not move the saved deadline on repeatedly logged local rejections', async () => {
        const { gmail } = await client();
        const transport = limitedFetch();
        await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('User-rate limit exceeded');
        const file = path.join(workDir, 'cache', 'gmail-cooldowns', fs.readdirSync(path.join(workDir, 'cache', 'gmail-cooldowns'))[0]);
        const record = fs.readFileSync(file, 'utf8');
        const modified = fs.statSync(file).mtimeMs;
        for (let i = 0; i < 3; i++) await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: transport })).rejects.toThrow('Mailbox reads are paused');
        expect(fs.readFileSync(file, 'utf8')).toBe(record);
        expect(fs.statSync(file).mtimeMs).toBe(modified);
        expect(transport).toHaveBeenCalledOnce();
        expect(new Set(requestEvents.map((event) => event.retryAfter)).size).toBe(1);
    });

    it('logs each actual SDK retry with one request ID and separate attempt numbers', async () => {
        const { gmail } = await client();
        let calls = 0;
        const transport = vi.fn<typeof fetch>(async () => {
            calls++;
            return calls === 1
                ? new Response(JSON.stringify({ error: { message: 'User-rate limit exceeded', errors: [{ reason: 'userRateLimitExceeded' }] } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '1' } })
                : new Response('{}', { headers: { 'content-type': 'application/json' } });
        });
        await gmail.users.threads.modify({ userId: 'me', id: 'private-thread', requestBody: { removeLabelIds: ['UNREAD'] } }, { fetchImplementation: transport });
        expect(transport).toHaveBeenCalledTimes(2);
        expect(requestEvents.map((event) => event.attempt)).toEqual([0, 1]);
        expect(requestEvents.map((event) => event.httpStatus)).toEqual([429, 200]);
        expect(new Set(requestEvents.map((event) => event.requestId)).size).toBe(1);
    });

    it('leaves explicitly requested mutations outside the read queue and never repeats a successful mutation', async () => {
        const { gmail } = await client();
        await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: limitedFetch() })).rejects.toThrow('User-rate limit exceeded');
        const transport = successfulFetch();
        await gmail.users.threads.modify({ userId: 'me', id: 'thread-1', requestBody: { removeLabelIds: ['UNREAD'] } }, { fetchImplementation: transport });
        expect(transport).toHaveBeenCalledOnce();
    });
});
