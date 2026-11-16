import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { forecastNextWeek } from './salesForecast';

const datasetPath = process.env.FINGAGE_OPENML_FILE;
const DAY_MS = 86_400_000;

describe.skipIf(!datasetPath)('OpenML 43383 sales forecast benchmark', () => {
  it('backtests the same 28-day model on weekly sales totals', () => {
    if (!datasetPath) throw new Error('FINGAGE_OPENML_FILE is required.');
    const data = readFileSync(datasetPath);
    expect(createHash('sha256').update(data).digest('hex')).toBe('880cdf8e70b49ec8fc4de52a53a21ad7a59eaa2fe060fe44b37413dc5b12d97b');
    const parts = data.toString('utf8').split(/\r?\n@data\s*\r?\n/i);
    expect(parts).toHaveLength(2);
    const rows = parts[1].split(/\r?\n/).filter((line) => line.trim());
    expect(rows).toHaveLength(9800);
    const daily = new Map<number, number>();
    for (const row of rows) {
      const match = row.match(/^[^,]*,[^,]*,(\d{2})\/(\d{2})\/(\d{4}),.*,(\d+(?:\.\d+)?)$/);
      if (!match) throw new Error('Unexpected OpenML row format.');
      const [, day, month, year, sales] = match;
      const timestamp = Date.UTC(Number(year), Number(month) - 1, Number(day));
      const date = new Date(timestamp);
      if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) {
        throw new Error('Invalid OpenML order date.');
      }
      daily.set(timestamp, (daily.get(timestamp) ?? 0) + Number(sales));
    }
    const dates = [...daily.keys()].sort((a, b) => a - b);
    const values: number[] = [];
    for (let date = dates[0]; date <= dates[dates.length - 1]; date += DAY_MS) values.push(daily.get(date) ?? 0);

    let absoluteError = 0;
    let baselineError = 0;
    let actualTotal = 0;
    let windows = 0;
    for (let start = 28; start + 7 <= values.length; start += 7) {
      const actual = values.slice(start, start + 7).reduce((sum, value) => sum + value, 0);
      const forecast = forecastNextWeek(values.slice(start - 28, start));
      const baseline = values.slice(start - 7, start).reduce((sum, value) => sum + value, 0);
      absoluteError += Math.abs(forecast - actual);
      baselineError += Math.abs(baseline - actual);
      actualTotal += actual;
      windows++;
    }
    expect(windows).toBeGreaterThan(0);
    expect(actualTotal).toBeGreaterThan(0);
    console.log(JSON.stringify({
      source: 'OpenML 43383 v1', firstDate: new Date(dates[0]).toISOString().slice(0, 10),
      lastDate: new Date(dates[dates.length - 1]).toISOString().slice(0, 10),
      rows: rows.length, windows, modelWape: absoluteError / actualTotal,
      previousWeekWape: baselineError / actualTotal,
    }));
  });
});
