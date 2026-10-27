import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GmailReadCoordinator } from './gmail-read-coordinator.js';

let directory: string;
const scope = 'a'.repeat(64);
function coordinator(instanceId = 'desktop', options: { concurrency?: number; intervalMs?: number; scope?: string } = {}) {
    return new GmailReadCoordinator({ directory, scope, instanceId, intervalMs: 0, ...options });
}
function deferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => { resolve = done; });
    return { promise, resolve };
}

beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gmail-quota-test-')); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

describe('Gmail read admission', () => {
    it('shares a cooldown across independent desktop/server coordinators and process restarts', async () => {
        const deadline = Date.now() + 60_000;
        coordinator('desktop').observe(deadline, 'gmail');
        const operation = vi.fn(async () => 'mail');
        await expect(coordinator('server').read(operation)).rejects.toThrow(new Date(deadline).toISOString());
        await expect(coordinator('restarted').read(operation)).rejects.toThrow('Mailbox reads are paused');
        expect(operation).not.toHaveBeenCalled();
        expect(JSON.parse(fs.readFileSync(path.join(directory, `${scope}-desktop.json`), 'utf8'))).toEqual({ until: deadline, source: 'gmail' });
    });

    it('keeps different credential scopes isolated', async () => {
        coordinator().observe(Date.now() + 60_000, 'gmail');
        await expect(coordinator('server', { scope: 'b'.repeat(64) }).read(async () => 'different account')).resolves.toBe('different account');
    });

    it('never lets one process shorten a longer deadline reported by another process', async () => {
        const now = Date.now();
        const first = coordinator();
        first.observe(now + 60_000, 'gmail');
        coordinator('server').observe(now + 120_000, 'gmail');
        first.observe(now + 30_000, 'default');
        await expect(coordinator('third').read(async () => undefined)).rejects.toThrow(new Date(now + 120_000).toISOString());
    });

    it('resumes after the actual deadline without extending it for blocked local reads', async () => {
        const now = Date.now();
        const first = coordinator();
        first.observe(now + 60_000, 'gmail');
        const record = fs.readFileSync(path.join(directory, `${scope}-desktop.json`), 'utf8');
        await expect(first.read(async () => undefined)).rejects.toThrow('rate-limited');
        expect(fs.readFileSync(path.join(directory, `${scope}-desktop.json`), 'utf8')).toBe(record);
        vi.spyOn(Date, 'now').mockReturnValue(now + 60_001);
        await expect(coordinator('server').read(async () => 'recovered')).resolves.toBe('recovered');
    });

    it('limits concurrent reads and queues additional requests', async () => {
        const gate = deferred();
        const reader = coordinator();
        let active = 0;
        let peak = 0;
        const operation = vi.fn(async () => { active++; peak = Math.max(peak, active); await gate.promise; active--; });
        const reads = Array.from({ length: 6 }, () => reader.read(operation));
        await vi.waitFor(() => expect(operation).toHaveBeenCalledTimes(2));
        gate.resolve();
        await Promise.all(reads);
        expect(operation).toHaveBeenCalledTimes(6);
        expect(peak).toBe(2);
    });

    it('paces read starts as well as limiting concurrency', async () => {
        const reader = coordinator('desktop', { intervalMs: 25 });
        const starts: number[] = [];
        await Promise.all(Array.from({ length: 4 }, () => reader.read(async () => { starts.push(Date.now()); })));
        expect(starts[3] - starts[0]).toBeGreaterThanOrEqual(65);
    });

    it('blocks already queued requests once a running request reports throttling', async () => {
        const gate = deferred();
        const reader = coordinator('desktop', { concurrency: 1 });
        const running = reader.read(async () => { await gate.promise; reader.observe(Date.now() + 60_000, 'gmail'); });
        const operation = vi.fn(async () => undefined);
        const waiting = expect(reader.read(operation)).rejects.toThrow('rate-limited');
        gate.resolve();
        await running;
        await waiting;
        expect(operation).not.toHaveBeenCalled();
    });

    it('removes cancelled requests from the queue without leaking permits', async () => {
        const gate = deferred();
        const reader = coordinator('desktop', { concurrency: 1 });
        const running = reader.read(() => gate.promise);
        const controller = new AbortController();
        const operation = vi.fn(async () => undefined);
        const rejected = expect(reader.read(operation, controller.signal)).rejects.toThrow('cancelled');
        controller.abort(new Error('cancelled'));
        await rejected;
        gate.resolve();
        await running;
        await reader.read(operation);
        expect(operation).toHaveBeenCalledOnce();
    });

    it('rejects pre-cancelled reads before any network operation', async () => {
        const controller = new AbortController();
        controller.abort(new Error('cancelled'));
        const operation = vi.fn(async () => undefined);
        await expect(coordinator().read(operation, controller.signal)).rejects.toThrow('cancelled');
        expect(operation).not.toHaveBeenCalled();
    });

    it('fails closed if an applicable shared record cannot be interpreted', async () => {
        fs.writeFileSync(path.join(directory, `${scope}-server.json`), '{broken');
        const operation = vi.fn(async () => undefined);
        await expect(coordinator().read(operation)).rejects.toThrow('No mailbox request was sent');
        expect(operation).not.toHaveBeenCalled();
    });
});
