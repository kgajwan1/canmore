import { describe, expect, it } from 'vitest';
import {
  FinGageSupportContextSchema,
  FinGageSupportAvailabilityRequestSchema,
  FinGageSupportBusinessContextRequestSchema,
  FinGageSupportKnowledgeRequestSchema,
  FinGageKnowledgeResultSchema,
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

  it('bounds knowledge requests and rejects scope, file access, or mutation overrides', () => {
    expect(FinGageSupportKnowledgeRequestSchema.parse({ sessionId: 'session-1' }))
      .toEqual({ sessionId: 'session-1', query: '', offset: 0, limit: 5, textOffset: 0 });
    for (const extra of [
      { ownerId: 'other' }, { businessId: 'other' }, { accountEmail: 'other@example.test' },
      { path: '/etc/private' }, { write: true }, { limit: 11 }, { limit: 0 },
      { offset: -1 }, { textOffset: 32_001 }, { query: 'x'.repeat(201) },
    ]) {
      expect(FinGageSupportKnowledgeRequestSchema.safeParse({ sessionId: 'session-1', ...extra }).success).toBe(false);
    }
  });

  it('bounds returned knowledge and does not accept fabricated timestamp types or raw metadata', () => {
    const record = { sourceRef: 'People/Alice.md', title: 'Alice', text: 'Reviewed context', fileModifiedAt: '2026-10-01T00:00:00Z', textOffset: 0, nextTextOffset: null, totalTextChars: 16 };
    const result = { source: 'user-selected-knowledge', notice: 'Curated and incomplete', retrievedAt: '2026-11-01T00:00:00Z', totalMatches: 1, hasMore: false, nextOffset: null, unavailableNotes: 0, requiresReview: false, records: [record] };
    expect(FinGageKnowledgeResultSchema.safeParse(result).success).toBe(true);
    for (const extra of [
      { records: Array.from({ length: 11 }, () => record) },
      { records: [{ ...record, text: 'x'.repeat(1601) }] },
      { records: [{ ...record, fileModifiedAt: 'unknown' }] },
      { records: [{ ...record, ownerId: 'private-owner' }] },
      { totalMatches: 51 }, { workspace: '/private/workspace' },
    ]) expect(FinGageKnowledgeResultSchema.safeParse({ ...result, ...extra }).success).toBe(false);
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