import { useEffect, useState } from 'react';
import type { InventoryMovement } from '../types';
import { forecastDemoSales, forecastRecordedSales } from '../salesForecast';

interface SalesForecastProps {
  movements: InventoryMovement[];
  businessLoaded: boolean;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

function formatDateRange(start: string, end: string): string {
  return dateFormatter.formatRange(new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`));
}

export function SalesForecast({ movements, businessLoaded }: SalesForecastProps) {
  const [now, setNow] = useState(() => new Date());
  const [demoMode, setDemoMode] = useState(false);
  useEffect(() => {
    const nextDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(0, nextDay - Date.now()));
    return () => window.clearTimeout(timer);
  }, [now]);
  const result = demoMode ? forecastDemoSales(now) : businessLoaded ? forecastRecordedSales(movements, now) : null;

  return (
    <section aria-label="Sales forecast" className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-bold text-slate-900">Sales forecast</h2>
          <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-600">{demoMode ? 'Demo' : 'Estimate'}</span>
        </div>
        <button type="button" onClick={() => setDemoMode(!demoMode)} className="px-3 py-1.5 rounded-xl border border-indigo-200 text-xs font-bold text-indigo-700 hover:bg-indigo-50 cursor-pointer">
          {demoMode ? 'Use business data' : 'Try demo data'}
        </button>
      </div>
      {demoMode && <p role="status" className="text-xs font-semibold text-amber-800">Demo sales only. Your business records won't change.</p>}
      {!result ? (
        <p className="text-xs text-slate-500">Load saved business records to calculate a forecast.</p>
      ) : result.status === 'unavailable' ? (
        <p className="text-xs text-slate-500">Forecast unavailable: {result.reason}</p>
      ) : (
        <>
          <div>
            <p className="text-xl font-bold text-slate-900">{result.predictedUnits.toLocaleString(undefined, { maximumFractionDigits: 2 })} units</p>
            <p className="text-xs text-slate-500">Estimated for {formatDateRange(result.forecastStart, result.forecastEnd)} (UTC)</p>
          </div>
          <div className="text-xs text-slate-600">
            <p>Last 28 days: {result.historyUnits.toLocaleString()} units across {result.saleCount.toLocaleString()} {demoMode ? 'demo' : 'recorded'} {result.saleCount === 1 ? 'sale' : 'sales'}.</p>
            <p className="text-slate-500">{formatDateRange(result.historyStart, result.historyEnd)} (UTC)</p>
          </div>
          <details className="text-xs text-slate-500">
            <summary className="cursor-pointer font-semibold text-indigo-700">How this is calculated</summary>
            <p className="mt-2">Sales from the last 28 days, divided by four. Today isn't included. This estimates units, not revenue.</p>
            {!demoMode && <p className="mt-1">Accuracy hasn't been validated for this business. It assumes recent sales continue and all sales are recorded; stockouts, returns, and seasonal changes aren't included. PostgreSQL loads at most the latest 200 inventory movements.</p>}
            <p className="mt-1">Model: {result.model}</p>
          </details>
        </>
      )}
    </section>
  );
}
