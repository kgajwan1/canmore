import type { InventoryMovement } from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
export const SALES_FORECAST_HISTORY_DAYS = 28;
export const SALES_FORECAST_HORIZON_DAYS = 7;
export const SALES_FORECAST_MODEL = 'moving-average-28d-v1';

export function forecastNextWeek(dailyValues: readonly number[]): number {
  if (dailyValues.length !== SALES_FORECAST_HISTORY_DAYS ||
      dailyValues.some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error('Sales forecasts require 28 non-negative daily values.');
  }
  const total = dailyValues.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total)) throw new Error('The sales total is too large to forecast.');
  return total / 4;
}

export type SalesForecast =
  | { status: 'unavailable'; reason: string }
  | {
      status: 'available';
      predictedUnits: number;
      historyUnits: number;
      saleCount: number;
      historyStart: string;
      historyEnd: string;
      forecastStart: string;
      forecastEnd: string;
      model: string;
    };

function dateLabel(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function utcDayStart(now: Date): number {
  if (!Number.isFinite(now.getTime())) throw new Error('A valid forecast date is required.');
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function forecastFromHistory(dailyValues: readonly number[], saleCount: number, today: number): Extract<SalesForecast, { status: 'available' }> {
  return {
    status: 'available',
    predictedUnits: forecastNextWeek(dailyValues),
    historyUnits: dailyValues.reduce((sum, value) => sum + value, 0),
    saleCount,
    historyStart: dateLabel(today - SALES_FORECAST_HISTORY_DAYS * DAY_MS),
    historyEnd: dateLabel(today - DAY_MS),
    forecastStart: dateLabel(today),
    forecastEnd: dateLabel(today + (SALES_FORECAST_HORIZON_DAYS - 1) * DAY_MS),
    model: SALES_FORECAST_MODEL,
  };
}

export function forecastDemoSales(now: Date): Extract<SalesForecast, { status: 'available' }> {
  const week = [3, 5, 4, 6, 8, 7, 2];
  const dailyValues = Array.from({ length: SALES_FORECAST_HISTORY_DAYS }, (_, index) => week[index % week.length]);
  return forecastFromHistory(dailyValues, dailyValues.length, utcDayStart(now));
}

export function forecastRecordedSales(movements: readonly InventoryMovement[], now: Date): SalesForecast {
  const today = utcDayStart(now);
  const start = today - SALES_FORECAST_HISTORY_DAYS * DAY_MS;
  const timestamps = movements.map((movement) => Date.parse(movement.occurredAt));
  if (timestamps.some((timestamp) => !Number.isFinite(timestamp))) {
    return { status: 'unavailable', reason: 'A saved inventory movement has an invalid date.' };
  }
  if (!timestamps.some((timestamp) => timestamp < start)) {
    return { status: 'unavailable', reason: 'At least 28 complete days of inventory movement history are needed. Recent history may be limited to the latest 200 movements.' };
  }

  const dailyValues = Array<number>(SALES_FORECAST_HISTORY_DAYS).fill(0);
  let saleCount = 0;
  let recordedUnits = 0;
  for (let index = 0; index < movements.length; index++) {
    const movement = movements[index];
    const timestamp = timestamps[index];
    if (movement.action !== 'sell' || timestamp < start || timestamp >= today) continue;
    if (!Number.isSafeInteger(movement.quantityDelta) || movement.quantityDelta >= 0) {
      return { status: 'unavailable', reason: 'A saved sale has an invalid quantity.' };
    }
    recordedUnits -= movement.quantityDelta;
    if (!Number.isSafeInteger(recordedUnits)) {
      return { status: 'unavailable', reason: 'Recorded sales exceed the supported quantity range.' };
    }
    dailyValues[Math.floor((timestamp - start) / DAY_MS)] += -movement.quantityDelta;
    saleCount++;
  }
  if (saleCount === 0) {
    return { status: 'unavailable', reason: 'No sales were recorded in the last 28 complete days.' };
  }

  return forecastFromHistory(dailyValues, saleCount, today);
}
