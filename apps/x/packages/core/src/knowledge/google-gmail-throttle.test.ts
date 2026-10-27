import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OAuthTokens } from '../auth/types.js';

let workDir: string;
let tokens: OAuthTokens;

beforeEach(() => {
    vi.resetModules();
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-transport-test-'));
    tokens = { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: Math.floor(Date.now() / 1000) + 3600, token_type: 'Bearer', scopes: ['https://www.googleapis.com/auth/gmail.modify'] };
    vi.doMock('../config/config.js', () => ({ WorkDir: workDir }));
    vi.doMock('../di/container.js', () => ({ default: { resolve: () => ({ read: async () => ({ tokens, mode: 'rowboat' }) }) } }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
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

    it('leaves explicitly requested mutations outside the read queue and never repeats a successful mutation', async () => {
        const { gmail } = await client();
        await expect(gmail.users.getProfile({ userId: 'me' }, { fetchImplementation: limitedFetch() })).rejects.toThrow('User-rate limit exceeded');
        const transport = successfulFetch();
        await gmail.users.threads.modify({ userId: 'me', id: 'thread-1', requestBody: { removeLabelIds: ['UNREAD'] } }, { fetchImplementation: transport });
        expect(transport).toHaveBeenCalledOnce();
    });
});
