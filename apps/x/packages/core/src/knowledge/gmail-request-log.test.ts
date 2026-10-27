import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServiceGmailRequestEvent } from '@x/shared/dist/service-events.js';
import { GmailCooldownError } from './gmail-read-coordinator.js';
import { describeGmailOperation, describeGmailProcess, traceGmailRequest, withGmailCaller, withGmailCallerFallback } from './gmail-request-log.js';

afterEach(() => vi.restoreAllMocks());
const options = { url: 'https://gmail.googleapis.com/gmail/v1/users/me/threads?q=secret-query', method: 'GET' };
const direct = <T>(run: () => Promise<T>) => run();
const ok = () => Promise.resolve({ status: 200, headers: new Headers(), data: { subject: 'private-subject' } });

describe('Gmail request diagnostics', () => {
    it('writes a schema-valid success row for every call, not just failures', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        await withGmailCaller({ callerCategory: 'background_sync', runId: 'gmail-cycle-1' }, () => traceGmailRequest(options, 'request-1', ok, direct, write));
        const event = write.mock.calls[0][0];
        expect(ServiceGmailRequestEvent.safeParse({ ...event, ts: new Date().toISOString() }).success).toBe(true);
        expect(event).toMatchObject({ type: 'gmail_request', service: 'gmail', callerCategory: 'background_sync', runId: 'gmail-cycle-1', requestId: 'request-1', operation: 'threads.search', httpStatus: 200, networkAttempted: true, retryReason: 'none' });
        expect(event.networkStartTs).toBeDefined();
        expect(JSON.stringify(event)).not.toContain('secret-query');
        expect(JSON.stringify(event)).not.toContain('private-subject');
    });

    it('records a local cooldown block with no HTTP response and no network timestamp', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        const request = vi.fn(ok);
        const deadline = Date.now() + 60_000;
        await expect(traceGmailRequest(options, 'blocked-1', request, async () => { throw new GmailCooldownError(deadline); }, write)).rejects.toThrow('rate-limited');
        expect(request).not.toHaveBeenCalled();
        expect(write.mock.calls[0][0]).toMatchObject({ httpStatus: null, networkAttempted: false, retryReason: 'local_limiter_block', retryAfter: new Date(deadline).toISOString() });
        expect(write.mock.calls[0][0]).not.toHaveProperty('networkStartTs');
        const event = { ...write.mock.calls[0][0], ts: new Date().toISOString() };
        expect(ServiceGmailRequestEvent.safeParse(event).success).toBe(true);
        expect(ServiceGmailRequestEvent.safeParse({ ...event, httpStatus: 429 }).success).toBe(false);
        expect(ServiceGmailRequestEvent.safeParse({ ...event, networkAttempted: true }).success).toBe(false);
    });

    it('distinguishes Google 403 throttles from local blocks and preserves the structured reason', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        await traceGmailRequest(options, 'limited-1', async () => ({ status: 403, headers: new Headers({ 'Retry-After': '120' }), data: { error: { message: 'private server response', errors: [{ reason: 'userRateLimitExceeded' }] } } }), direct, write);
        expect(write.mock.calls[0][0]).toMatchObject({ httpStatus: 403, networkAttempted: true, retryReason: 'google_rate_limit', providerReason: 'userRateLimitExceeded' });
        expect(write.mock.calls[0][0].retryAfter).toBeDefined();
        expect(JSON.stringify(write.mock.calls)).not.toContain('private server response');
    });

    it('distinguishes network failures, non-quota HTTP failures, cancellation, and admission errors', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        await expect(traceGmailRequest(options, 'network', async () => { throw new Error('private socket error'); }, direct, write)).rejects.toThrow('private socket error');
        expect(write.mock.calls.at(-1)?.[0]).toMatchObject({ networkAttempted: true, httpStatus: null, retryReason: 'network_error' });
        await traceGmailRequest(options, 'http', async () => ({ status: 404, headers: new Headers(), data: {} }), direct, write);
        expect(write.mock.calls.at(-1)?.[0]).toMatchObject({ networkAttempted: true, httpStatus: 404, retryReason: 'http_error' });
        const controller = new AbortController();
        controller.abort(new Error('cancelled'));
        await expect(traceGmailRequest({ ...options, signal: controller.signal }, 'cancel', ok, async () => { throw controller.signal.reason; }, write)).rejects.toThrow('cancelled');
        expect(write.mock.calls.at(-1)?.[0]).toMatchObject({ networkAttempted: false, httpStatus: null, retryReason: 'cancelled' });
        await expect(traceGmailRequest(options, 'admission', ok, async () => { throw new Error('state unreadable'); }, write)).rejects.toThrow('state unreadable');
        expect(write.mock.calls.at(-1)?.[0]).toMatchObject({ networkAttempted: false, httpStatus: null, retryReason: 'local_admission_error' });
    });

    it('preserves retry correlation and does not override a chat caller with a nested profile fallback', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        await withGmailCaller({ callerCategory: 'support', runId: 'turn-1', toolCallId: 'tool-1' }, () => withGmailCallerFallback('profile_check', () => traceGmailRequest({ ...options, retryConfig: { currentRetryAttempt: 1 } }, 'request-retry', ok, direct, write)));
        expect(write.mock.calls[0][0]).toMatchObject({ callerCategory: 'support', runId: 'turn-1', toolCallId: 'tool-1', requestId: 'request-retry', attempt: 1 });
        await withGmailCallerFallback('profile_check', () => traceGmailRequest(options, 'profile', ok, direct, write));
        expect(write.mock.calls[1][0]).toMatchObject({ callerCategory: 'profile_check' });
    });

    it('keeps concurrent asynchronous caller scopes separate', async () => {
        const write = vi.fn().mockResolvedValue(undefined);
        await Promise.all(['turn-a', 'turn-b'].map((runId) => withGmailCaller({ callerCategory: 'chat_read_view', runId }, async () => {
            await Promise.resolve();
            return traceGmailRequest(options, runId, ok, direct, write);
        })));
        expect(write.mock.calls.map(([event]) => event.runId).sort()).toEqual(['turn-a', 'turn-b']);
    });

    it('never converts a successful request into a failure when logging is unavailable', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const write = vi.fn().mockRejectedValue(new Error('Disk unavailable'));
        await expect(traceGmailRequest(options, 'safe', ok, direct, write)).resolves.toMatchObject({ status: 200 });
    });

    it('distinguishes the child server even when it uses the Electron executable in Node mode', () => {
        expect(describeGmailProcess(['/Electron', '/apps/server/dist/standalone.js'], true)).toBe('rowboat_server');
        expect(describeGmailProcess(['/node', '/bundle/rowboat-server.cjs'], false)).toBe('rowboat_server');
        expect(describeGmailProcess(['/Electron', '.'], true)).toBe('electron_main');
        expect(describeGmailProcess(['/node', 'worker.js'], false)).toBe('node');
    });

    it.each([
        ['https://gmail.googleapis.com/gmail/v1/users/private-account/profile', 'GET', 'profile.get'],
        ['https://gmail.googleapis.com/gmail/v1/users/me/threads/private-thread', 'GET', 'threads.get'],
        ['https://gmail.googleapis.com/gmail/v1/users/me/messages/private-message/attachments/private-attachment', 'GET', 'attachments.get'],
        ['https://gmail.googleapis.com/gmail/v1/users/me/messages/send', 'POST', 'messages.send'],
        ['https://gmail.googleapis.com/gmail/v1/users/me/drafts/private-draft', 'DELETE', 'drafts.delete'],
        ['https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=private-id', 'GET', 'history.list'],
    ])('normalizes an API path without exposing identifiers: %s', (url, method, expected) => {
        expect(describeGmailOperation(url, method)).toBe(expected);
    });
});
