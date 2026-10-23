import { describe, expect, it } from 'vitest';
import {
  FinGageSupportContextSchema,
  FinGageSupportAvailabilityRequestSchema,
  FinGageSupportBusinessContextRequestSchema,
  RowboatHostEventSchema,
} from './rowboat-host.js';

describe('Rowboat host contract', () => {
  it('accepts support context with screen-scoped metrics', () => {
    expect(FinGageSupportContextSchema.parse({
      screen: 'inventory',
      businessId: 'business-1',
      metrics: { lowStockItems: 3 },
    })).toMatchObject({ screen: 'inventory' });
  });

  it('validates desktop availability requests without accepting a caller-supplied business scope', () => {
    expect(FinGageSupportAvailabilityRequestSchema.parse({ sessionId: 'session-1', query: ' A4 paper ' }))
      .toEqual({ sessionId: 'session-1', query: 'A4 paper' });
    for (const payload of [
      { sessionId: '', query: 'paper' },
      { sessionId: 'session-1', query: ' ' },
      { sessionId: 'session-1', query: 'x'.repeat(201) },
      { sessionId: 'session-1', query: 'paper', businessId: 'other-business' },
      { sessionId: 'session-1', query: 'paper', ownerId: 'other-owner' },
    ]) {
      expect(FinGageSupportAvailabilityRequestSchema.safeParse(payload).success).toBe(false);
    }
  });

  it('bounds read-only business context and rejects SQL or business scope overrides', () => {
    expect(FinGageSupportBusinessContextRequestSchema.parse({ sessionId: 'session-1', entity: 'inventoryItems' }))
      .toEqual({ sessionId: 'session-1', entity: 'inventoryItems', query: '', offset: 0, limit: 20 });
    const request = { sessionId: 'session-1', entity: 'invoices' };
    for (const extra of [
      { entity: 'arbitraryTable' }, { businessId: 'other' }, { ownerId: 'other' },
      { sql: 'SELECT *' }, { limit: 51 }, { limit: 0 }, { offset: -1 }, { query: 'x'.repeat(201) },
    ]) {
      expect(FinGageSupportBusinessContextRequestSchema.safeParse({ ...request, ...extra }).success).toBe(false);
    }
  });

  it('rejects a support send action without a message', () => {
    expect(RowboatHostEventSchema.safeParse({ action: 'support:send' }).success).toBe(false);
  });

  it('preserves a typed unavailable capability state', () => {
    expect(RowboatHostEventSchema.parse({
      action: 'integrations:open',
      error: {
        code: 'temporarily-unavailable',
        message: 'Integrations are unavailable while Rowboat starts.',
      },
    }).error?.code).toBe('temporarily-unavailable');
  });
});