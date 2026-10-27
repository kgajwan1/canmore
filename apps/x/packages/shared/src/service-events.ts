import z from 'zod';

export const ServiceName = z.enum([
  'graph',
  'gmail',
  'outlook',
  'calendar',
  'fireflies',
  'granola',
  'slack',
  'voice_memo',
  'email_labeling',
  'note_tagging',
  'agent_notes',
]);

const ServiceEventBase = z.object({
  service: ServiceName,
  runId: z.string(),
  ts: z.iso.datetime(),
  level: z.enum(['info', 'warn', 'error']),
  message: z.string(),
});

export const ServiceRunStartEvent = ServiceEventBase.extend({
  type: z.literal('run_start'),
  trigger: z.enum(['timer', 'manual', 'startup']).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export const ServiceChangesIdentifiedEvent = ServiceEventBase.extend({
  type: z.literal('changes_identified'),
  counts: z.record(z.string(), z.number()).optional(),
  items: z.array(z.string()).optional(),
  truncated: z.boolean().optional(),
});

export const ServiceProgressEvent = ServiceEventBase.extend({
  type: z.literal('progress'),
  step: z.string().optional(),
  current: z.number().optional(),
  total: z.number().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const ServiceRunCompleteEvent = ServiceEventBase.extend({
  type: z.literal('run_complete'),
  durationMs: z.number(),
  outcome: z.enum(['ok', 'idle', 'skipped', 'error']),
  summary: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  items: z.array(z.string()).optional(),
  truncated: z.boolean().optional(),
});

export const ServiceErrorEvent = ServiceEventBase.extend({
  type: z.literal('error'),
  error: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
});

export const GmailCallerCategory = z.enum([
  'background_sync', 'background_maintenance', 'chat_read_view', 'chat_gmail_tool', 'support', 'ask_mail',
  'mailbox_api', 'profile_check', 'contacts_index', 'agent_notes', 'unattributed',
]);

export const ServiceGmailRequestEvent = ServiceEventBase.extend({
  type: z.literal('gmail_request'),
  service: z.literal('gmail'),
  requestId: z.string(),
  attempt: z.number().int().nonnegative(),
  operation: z.string().max(100),
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OTHER']),
  callerCategory: GmailCallerCategory,
  process: z.enum(['electron_main', 'rowboat_server', 'node']),
  pid: z.number().int().positive(),
  sessionId: z.string().optional(),
  toolCallId: z.string().optional(),
  startTs: z.iso.datetime(),
  networkStartTs: z.iso.datetime().optional(),
  endTs: z.iso.datetime(),
  durationMs: z.number().nonnegative(),
  networkAttempted: z.boolean(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  retryReason: z.enum(['none', 'local_limiter_block', 'local_admission_error', 'cancelled', 'network_error', 'google_rate_limit', 'http_error']),
  providerReason: z.string().max(100).optional(),
  retryAfter: z.iso.datetime().optional(),
}).refine((event) => event.networkAttempted === !!event.networkStartTs && (event.networkAttempted || event.httpStatus === null), 'Local rejections have no network timestamp or HTTP status.')
  .refine((event) => event.retryReason !== 'local_limiter_block' || (!event.networkAttempted && !!event.retryAfter), 'Cooldown blocks must identify the existing deadline without claiming a network request.');

export const ServiceEvent = z.union([
  ServiceGmailRequestEvent,
  ServiceRunStartEvent,
  ServiceChangesIdentifiedEvent,
  ServiceProgressEvent,
  ServiceRunCompleteEvent,
  ServiceErrorEvent,
]);

export type ServiceNameType = z.infer<typeof ServiceName>;
export type ServiceEventType = z.infer<typeof ServiceEvent>;
