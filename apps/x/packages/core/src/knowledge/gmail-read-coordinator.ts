import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { GmailCooldownSource } from './gmail-rate-limit.js';

interface Cooldown {
    until: number;
    source: GmailCooldownSource;
}

export class GmailCooldownError extends Error {
    constructor(readonly until: number) {
        super(`Gmail is temporarily rate-limited. Retry after ${new Date(until).toISOString()}. Mailbox reads are paused; reconnecting is not required.`);
        this.name = 'GmailCooldownError';
    }
}

interface Waiter {
    resolve: () => void;
    reject: (error: unknown) => void;
    signal?: AbortSignal | null;
    abort: () => void;
}

export class GmailReadCoordinator {
    private cooldown: Cooldown = { until: 0, source: 'default' };
    private active = 0;
    private nextStartAt = 0;
    private readonly waiting: Waiter[] = [];
    private readonly directory: string;
    private readonly scope: string;
    private readonly instanceId: string;
    private readonly onCooldown?: (cooldown: Cooldown) => void;
    private readonly concurrency: number;
    private readonly intervalMs: number;

    constructor(options: {
        directory: string;
        scope: string;
        instanceId?: string;
        onCooldown?: (cooldown: Cooldown) => void;
        concurrency?: number;
        intervalMs?: number;
    }) {
        if (!/^[a-f0-9]{64}$/.test(options.scope)) throw new Error('Invalid Gmail cooldown scope.');
        this.directory = options.directory;
        this.scope = options.scope;
        this.instanceId = options.instanceId ?? String(process.pid);
        if (!/^[a-zA-Z0-9_-]+$/.test(this.instanceId)) throw new Error('Invalid Gmail cooldown instance.');
        this.onCooldown = options.onCooldown;
        this.concurrency = options.concurrency ?? 1;
        this.intervalMs = options.intervalMs ?? 1000;
    }

    observe(until: number, source: GmailCooldownSource): void {
        if (!Number.isFinite(until) || until <= Date.now()) return;
        if (until > this.cooldown.until) this.cooldown = { until: Math.min(until, Date.now() + 6 * 60 * 60_000), source };
        this.onCooldown?.(this.cooldown);
        const target = path.join(this.directory, `${this.scope}-${this.instanceId}.json`);
        const temporary = `${target}.${randomUUID()}.tmp`;
        try {
            fs.mkdirSync(this.directory, { recursive: true, mode: 0o700 });
            fs.writeFileSync(temporary, JSON.stringify(this.cooldown), { mode: 0o600, flag: 'wx' });
            fs.renameSync(temporary, target);
        } catch (error) {
            console.warn('[Gmail] Could not share the cooldown with other processes:', error);
        } finally {
            try {
                fs.unlinkSync(temporary);
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[Gmail] Could not remove a temporary cooldown record:', error);
            }
        }
    }

    private assertAllowed(): void {
        let names: string[];
        try {
            names = fs.readdirSync(this.directory);
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Gmail cooldown state cannot be read. No mailbox request was sent.');
            names = [];
        }
        for (const name of names) {
            if (!name.startsWith(`${this.scope}-`) || !name.endsWith('.json')) continue;
            try {
                const file = path.join(this.directory, name);
                if (fs.statSync(file).size > 1024) continue;
                const state = JSON.parse(fs.readFileSync(file, 'utf8')) as Cooldown;
                if (Number.isFinite(state.until) && state.until > this.cooldown.until && state.until <= Date.now() + 6 * 60 * 60_000 && (state.source === 'gmail' || state.source === 'default')) this.cooldown = state;
            } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Gmail cooldown state is unavailable. No mailbox request was sent.');
            }
        }
        if (this.cooldown.until > Date.now()) {
            this.onCooldown?.(this.cooldown);
            throw new GmailCooldownError(this.cooldown.until);
        }
    }

    private acquire(signal?: AbortSignal | null): Promise<void> {
        signal?.throwIfAborted();
        if (this.active < this.concurrency) {
            this.active += 1;
            return Promise.resolve();
        }
        return new Promise((resolve, reject) => {
            const waiter: Waiter = {
                resolve, reject, signal,
                abort: () => {
                    const index = this.waiting.indexOf(waiter);
                    if (index !== -1) this.waiting.splice(index, 1);
                    reject(signal?.reason ?? new Error('Gmail read cancelled.'));
                },
            };
            this.waiting.push(waiter);
            signal?.addEventListener('abort', waiter.abort, { once: true });
        });
    }

    private release(): void {
        this.active -= 1;
        const next = this.waiting.shift();
        if (!next) return;
        next.signal?.removeEventListener('abort', next.abort);
        this.active += 1;
        next.resolve();
    }

    async read<T>(operation: () => Promise<T>, signal?: AbortSignal | null): Promise<T> {
        signal?.throwIfAborted();
        this.assertAllowed();
        await this.acquire(signal);
        try {
            for (;;) {
                signal?.throwIfAborted();
                this.assertAllowed();
                const wait = this.nextStartAt - Date.now();
                if (wait <= 0) {
                    this.nextStartAt = Date.now() + this.intervalMs;
                    return await operation();
                }
                await delay(wait, undefined, { signal: signal ?? undefined });
            }
        } finally {
            this.release();
        }
    }
}
