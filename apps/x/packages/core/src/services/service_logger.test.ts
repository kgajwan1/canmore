import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceEvent } from '@x/shared/dist/service-events.js';

let directory: string;
let logger: import('./service_logger.js').ServiceLogger | undefined;
beforeEach(() => {
    vi.resetModules();
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-service-log-'));
    vi.doMock('../config/config.js', () => ({ WorkDir: directory }));
});
afterEach(async () => {
    await logger?.close();
    logger = undefined;
    vi.doUnmock('../config/config.js');
    vi.restoreAllMocks();
    vi.resetModules();
    fs.rmSync(directory, { recursive: true, force: true });
});

describe('Gmail request rows in the service JSONL pipeline', () => {
    it('recovers the write queue after a file error without emitting an unhandled stream error', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { ServiceLogger } = await import('./service_logger.js');
        fs.mkdirSync(path.join(directory, 'logs', 'services.jsonl'), { recursive: true });
        logger = new ServiceLogger();
        const event = { type: 'run_start' as const, service: 'gmail' as const, runId: 'cycle-1', level: 'info' as const, message: 'Syncing Gmail' };
        await expect(logger.log(event)).rejects.toBeDefined();
        fs.rmdirSync(path.join(directory, 'logs', 'services.jsonl'));
        await logger.log(event);
        expect(JSON.parse(fs.readFileSync(path.join(directory, 'logs', 'services.jsonl'), 'utf8')).type).toBe('run_start');
    });

    it('persists success, provider rejection, and local block rows beside lifecycle events without publishing request rows to the UI', async () => {
        const { ServiceLogger } = await import('./service_logger.js');
        const { serviceBus } = await import('./service_bus.js');
        const { traceGmailRequest, withGmailCaller } = await import('../knowledge/gmail-request-log.js');
        const { GmailCooldownError } = await import('../knowledge/gmail-read-coordinator.js');
        logger = new ServiceLogger();
        const published = vi.spyOn(serviceBus, 'publish').mockResolvedValue(undefined);
        await logger.log({ type: 'run_start', service: 'gmail', runId: 'cycle-1', level: 'info', message: 'Syncing Gmail', trigger: 'timer' });
        const write = logger.log.bind(logger);
        const options = { url: 'https://gmail.googleapis.com/gmail/v1/users/me/threads?q=private-query', method: 'GET' };
        const direct = <T>(run: () => Promise<T>) => run();
        await withGmailCaller({ callerCategory: 'background_sync', runId: 'cycle-1' }, () => traceGmailRequest(options, 'success', async () => ({ status: 200, headers: new Headers(), data: { secretBody: 'private-message-body' } }), direct, write));
        await traceGmailRequest(options, 'provider-rejection', async () => ({ status: 429, headers: new Headers({ 'Retry-After': '120' }), data: {} }), direct, write);
        await expect(traceGmailRequest(options, 'local-block', async () => { throw new Error('Must not call transport'); }, async () => { throw new GmailCooldownError(Date.now() + 60_000); }, write)).rejects.toThrow('rate-limited');
        const raw = fs.readFileSync(path.join(directory, 'logs', 'services.jsonl'), 'utf8');
        const rows = raw.trim().split('\n').map((line) => ServiceEvent.parse(JSON.parse(line)));
        expect(rows.map((row) => row.type)).toEqual(['run_start', 'gmail_request', 'gmail_request', 'gmail_request']);
        expect(rows[1]).toMatchObject({ httpStatus: 200, networkAttempted: true, callerCategory: 'background_sync' });
        expect(rows[2]).toMatchObject({ httpStatus: 429, networkAttempted: true, retryReason: 'google_rate_limit' });
        expect(rows[3]).toMatchObject({ httpStatus: null, networkAttempted: false, retryReason: 'local_limiter_block' });
        expect(published).toHaveBeenCalledOnce();
        expect(published.mock.calls[0][0].type).toBe('run_start');
        expect(raw).not.toContain('private-query');
        expect(raw).not.toContain('private-message-body');
    });
});
