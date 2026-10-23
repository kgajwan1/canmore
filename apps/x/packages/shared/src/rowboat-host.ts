import { z } from 'zod';
import { BrowserStateSchema } from './browser-control.js';

export const FinGageSupportContextSchema = z.object({
  screen: z.string().min(1),
  businessId: z.string().min(1).optional(),
  recordType: z.string().min(1).optional(),
  recordId: z.string().min(1).optional(),
  dateRange: z.object({
    from: z.string().min(1),
    to: z.string().min(1),
  }).optional(),
  metrics: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
}).strict();

export const FinGageSupportAvailabilityRequestSchema = z.object({
  sessionId: z.string().min(1),
  query: z.string().trim().min(1).max(200),
}).strict();

export const FinGageBusinessContextQuerySchema = z.object({
  entity: z.enum([
    'overview', 'profile', 'stats', 'inventoryItems', 'inventoryMovements',
    'lowStockActions', 'restockOrders', 'invoices', 'bills', 'employees',
    'deadlines', 'inventoryCommitments',
  ]),
  query: z.string().trim().max(200).default(''),
  offset: z.number().int().nonnegative().default(0),
  limit: z.number().int().min(1).max(50).default(20),
}).strict();

export const FinGageSupportBusinessContextRequestSchema = FinGageBusinessContextQuerySchema.extend({
  sessionId: z.string().min(1),
});

export type FinGageBusinessContextQuery = z.infer<typeof FinGageBusinessContextQuerySchema>;

export const RowboatHostActionSchema = z.enum([
  'support:open',
  'support:send',
  'integrations:open',
  'integrations:openConnections',
  'integrations:openMcp',
  'sources:openEmail',
  'sources:openCalendar',
]);

export const RowboatCapabilityErrorCodeSchema = z.enum([
  'not-configured',
  'authorization-required',
  'permission-denied',
  'temporarily-unavailable',
  'invalid-request',
  'approval-required',
]);

export const RowboatCapabilityErrorSchema = z.object({
  code: RowboatCapabilityErrorCodeSchema,
  message: z.string().min(1),
}).strict();

export const RowboatHostEventSchema = z.object({
  action: RowboatHostActionSchema,
  context: FinGageSupportContextSchema.optional(),
  message: z.string().min(1).optional(),
  error: RowboatCapabilityErrorSchema.optional(),
}).strict().superRefine((value, issue) => {
  if (value.action === 'support:send' && !value.message) {
    issue.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['message'],
      message: 'A message is required when sending support context.',
    });
  }
});

export type FinGageSupportContext = z.infer<typeof FinGageSupportContextSchema>;
export type RowboatHostAction = z.infer<typeof RowboatHostActionSchema>;
export type RowboatCapabilityErrorCode = z.infer<typeof RowboatCapabilityErrorCodeSchema>;
export type RowboatCapabilityError = z.infer<typeof RowboatCapabilityErrorSchema>;
export type RowboatHostEvent = z.infer<typeof RowboatHostEventSchema>;
export type BrowserState = z.infer<typeof BrowserStateSchema>;

export interface RowboatApi {
  support: {
    open(context?: FinGageSupportContext): Promise<void>;
    send(message: string, context?: FinGageSupportContext): Promise<void>;
  };
  integrations: {
    open(): Promise<void>;
    openConnections(): Promise<void>;
    openMcp(): Promise<void>;
  };
  browser: {
    open(): Promise<void>;
    close(): Promise<void>;
    getState(): Promise<BrowserState>;
  };
  sources: {
    openEmail(): Promise<void>;
    openCalendar(): Promise<void>;
  };
}