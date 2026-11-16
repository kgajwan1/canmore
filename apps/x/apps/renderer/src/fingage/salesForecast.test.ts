import { describe, expect, it } from 'vitest';
import type { InventoryMovement } from './types';
import { forecastNextWeek, forecastRecordedSales } from './salesForecast';

const now = new Date('2026-11-15T12:00:00Z');

function movement(occurredAt: string, action: InventoryMovement['action'], quantityDelta: number): InventoryMovement {
  return {
    id: occurredAt, itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku',
    quantityDelta, action, reason: 'Test', occurredAt, ownerId: 'owner', businessId: 'business', actorUserId: 'actor',
  };
}

describe('sales forecast', () => {
  it('forecasts seven days from 28 daily values', () => {
    expect(forecastNextWeek(Array(28).fill(2))).toBe(14);
    expect(() => forecastNextWeek([1])).toThrow();
    expect(() => forecastNextWeek(Array(28).fill(-1))).toThrow();
    expect(() => forecastNextWeek(Array(28).fill(Number.MAX_VALUE))).toThrow();
  });

  it('uses recorded sales in the last 28 complete UTC days only', () => {
    const result = forecastRecordedSales([
      movement('2026-10-17T23:00:00Z', 'receive', 20),
      movement('2026-10-18T00:00:00Z', 'sell', -8),
      movement('2026-11-14T23:59:59Z', 'sell', -4),
      movement('2026-11-15T00:00:00Z', 'sell', -50),
      movement('2026-11-13T12:00:00Z', 'remove', -10),
    ], now);
    expect(result).toMatchObject({
      status: 'available', predictedUnits: 3, historyUnits: 12, saleCount: 2,
      historyStart: '2026-10-18', historyEnd: '2026-11-14',
      forecastStart: '2026-11-15', forecastEnd: '2026-11-21', model: 'moving-average-28d-v1',
    });
  });

  it('does not forecast with incomplete history or no recent sales', () => {
    expect(forecastRecordedSales([movement('2026-11-14T12:00:00Z', 'sell', -1)], now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('28 complete days') });
    expect(forecastRecordedSales(Array.from({ length: 200 }, () => movement('2026-10-19T00:00:00Z', 'sell', -1)), now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('latest 200') });
    expect(forecastRecordedSales([movement('2026-10-01T00:00:00Z', 'receive', 1)], now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('No sales') });
  });

  it('rejects malformed dates and quantities rather than forecasting from them', () => {
    expect(forecastRecordedSales([movement('bad', 'sell', -1)], now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('invalid date') });
    expect(forecastRecordedSales([movement('2026-10-01T00:00:00Z', 'receive', 1), movement('2026-11-01T00:00:00Z', 'sell', 1)], now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('invalid quantity') });
    expect(forecastRecordedSales([movement('2026-10-01T00:00:00Z', 'receive', 1), movement('2026-11-01T00:00:00Z', 'sell', -Number.MAX_SAFE_INTEGER), movement('2026-11-02T00:00:00Z', 'sell', -1)], now)).toMatchObject({ status: 'unavailable', reason: expect.stringContaining('supported quantity range') });
  });
});
