import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { z } from 'zod';
import type { Common } from 'googleapis';
import type { GmailCallerCategory, ServiceGmailRequestEvent } from '@x/shared/dist/service-events.js';
import { serviceLogger } from '../services/service_logger.js';
import { GmailCooldownError } from './gmail-read-coordinator.js';
import { isRateLimitError, rateLimitDeadlineMs } from './gmail-rate-limit.js';

type RequestEvent = z.infer<typeof ServiceGmailRequestEvent>;
export interface GmailCaller {
    callerCategory: z.infer<typeof GmailCallerCategory>;
    runId?: string;
    sessionId?: string | null;
    toolCallId?: string;
}
const callers = new AsyncLocalStorage<GmailCaller>();

export function withGmailCaller<T>(caller: GmailCaller, operation: () => T): T {
    return callers.run(caller, operation);
}

export function getGmailCaller(): GmailCaller | undefined {
    return callers.getStore();
}

export function withGmailCallerFallback<T>(callerCategory: GmailCaller['callerCategory'], operation: () => T): T {
    return callers.getStore() ? operation() : withGmailCaller({ callerCategory }, operation);
}

export function describeGmailOperation(url: string | URL, method: string): string {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const root = parts.indexOf('users');
    const resource = root < 0 ? undefined : parts[root + 2];
    const tail = root < 0 ? [] : parts.slice(root + 3);
    if (resource === 'profile') return 'profile.get';
    if (resource === 'history') return 'history.list';
    if (resource === 'messages' && tail[1] === 'attachments') return 'attachments.get';
    if (!resource || !['threads', 'messages', 'drafts', 'labels', 'settings', 'watch', 'stop'].includes(resource)) return 'other';
    const actions = new Set(['send', 'modify', 'trash', 'untrash', 'batchModify', 'batchDelete', 'insert', 'import']);
    const action = tail.find((part) => actions.has(part));
    if (action) return `${resource}.${action}`;
    if (method === 'GET' || method === 'HEAD') return `${resource}.${tail.length ? 'get' : parsed.searchParams.has('q') ? 'search' : 'list'}`;
    return `${resource}.${method === 'DELETE' ? 'delete' : method === 'POST' ? 'create' : method === 'PUT' ? 'update' : method === 'PATCH' ? 'patch' : 'other'}`;
}

export function describeGmailProcess(argv: readonly string[], electron: boolean): RequestEvent['process'] {
    if (argv.some((arg) => /(?:^|[/\\])(?:standalone\.js|rowboat-server\.cjs)$/.test(arg))) return 'rowboat_server';
    return electron ? 'electron_main' : 'node';
}

const PROVIDER_REASONS = new Set(['userRateLimitExceeded', 'rateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded', 'concurrentLimitExceeded', 'backendError', 'authError', 'insufficientPermissions', 'notFound', 'invalid', 'forbidden']);

export async function traceGmailRequest<T extends { status: number; headers: unknown; data: unknown }>(
    options: { url: string | URL; method?: string; signal?: AbortSignal | null; retryConfig?: { currentRetryAttempt?: number }; retryDeadline?: () => number | undefined },
    requestId: string,
    request: () => Promise<T>,
    admit: (operation: () => Promise<T>) => Promise<T>,
    write: (event: Omit<RequestEvent, 'ts'>) => Promise<void> = (event) => serviceLogger.log(event),
): Promise<T> {
    const startTs = new Date().toISOString();
    const started = performance.now();
    const caller = getGmailCaller();
    let networkStartTs: string | undefined;
    let response: T | undefined;
    let failure: unknown;
    try {
        return await admit(async () => {
            networkStartTs = new Date().toISOString();
            response = await request();
            return response;
        });
    } catch (error) {
        failure = error;
        throw error;
    } finally {
        const data = response?.data as { error?: { message?: string; errors?: { reason?: string }[] } } | undefined;
        const error = response ? { response, status: response.status, message: typeof response.data === 'string' ? response.data : data?.error?.message ?? '' } as unknown as Common.GaxiosError : undefined;
        const limited = error ? isRateLimitError(error) : false;
        const deadline = failure instanceof GmailCooldownError ? failure.until : limited && error ? options.retryDeadline?.() ?? rateLimitDeadlineMs(error) : null;
        const providerReason = data?.error?.errors?.find((entry) => entry.reason && PROVIDER_REASONS.has(entry.reason))?.reason;
        const httpStatus = response?.status ?? null;
        const retryReason: RequestEvent['retryReason'] = failure instanceof GmailCooldownError ? 'local_limiter_block'
            : options.signal?.aborted ? 'cancelled'
                : !networkStartTs ? 'local_admission_error'
                    : !response ? 'network_error'
                        : limited ? 'google_rate_limit'
                            : response.status >= 400 ? 'http_error' : 'none';
        const method = options.method?.toUpperCase() ?? 'GET';
        const processKind = describeGmailProcess(process.argv, !!process.versions.electron);
        const event: Omit<RequestEvent, 'ts'> = {
            type: 'gmail_request', service: 'gmail',
            runId: caller?.runId ?? `gmail_request_${requestId}`,
            requestId, attempt: options.retryConfig?.currentRetryAttempt ?? 0,
            operation: describeGmailOperation(options.url, method),
            method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method as RequestEvent['method'] : 'OTHER',
            callerCategory: caller?.callerCategory ?? 'unattributed', process: processKind, pid: process.pid,
            ...(caller?.sessionId ? { sessionId: caller.sessionId } : {}),
            ...(caller?.toolCallId ? { toolCallId: caller.toolCallId } : {}),
            startTs, ...(networkStartTs ? { networkStartTs } : {}), endTs: new Date().toISOString(),
            durationMs: Math.max(0, performance.now() - started), networkAttempted: !!networkStartTs,
            httpStatus, retryReason, ...(providerReason ? { providerReason } : {}),
            ...(deadline ? { retryAfter: new Date(deadline).toISOString() } : {}),
            level: limited || retryReason === 'local_limiter_block' ? 'warn' : failure || (httpStatus ?? 0) >= 400 ? 'error' : 'info',
            message: 'Gmail API request',
        };
        try {
            await write(event);
        } catch {
            console.warn('[Gmail] Request diagnostics could not be written.');
        }
    }
}

export function gmailSyncCaller(): GmailCaller {
    return { callerCategory: 'background_sync', runId: `gmail_cycle_${randomUUID()}` };
}
