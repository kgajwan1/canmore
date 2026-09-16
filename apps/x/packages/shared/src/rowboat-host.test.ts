import { describe, expect, it } from 'vitest';
import {
  FinGageSupportContextSchema,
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