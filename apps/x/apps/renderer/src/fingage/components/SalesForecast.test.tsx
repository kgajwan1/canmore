import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { InventoryMovement } from '../types';
import { SalesForecast } from './SalesForecast';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('does not display a forecast before business records load', () => {
  render(<SalesForecast movements={[]} businessLoaded={false} />);
  expect(screen.getByText(/Load saved business records/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try demo data' }));
  expect(screen.getByText('35 units')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent("Demo sales only. Your business records won't change.");
  fireEvent.click(screen.getByRole('button', { name: 'Use business data' }));
  expect(screen.getByText(/Load saved business records/)).toBeInTheDocument();
});

it('labels a forecast and its evidence distinctly from facts', () => {
  const now = Date.now();
  const entry = (daysAgo: number, action: 'receive' | 'sell', quantityDelta: number): InventoryMovement => ({
    id: String(daysAgo), itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku', quantityDelta, action, reason: 'Test',
    occurredAt: new Date(now - daysAgo * 86_400_000).toISOString(), ownerId: 'owner', businessId: 'business', actorUserId: 'actor',
  });

  render(<SalesForecast movements={[entry(30, 'receive', 10), entry(1, 'sell', -8)]} businessLoaded />);
  expect(screen.getByText('Estimate')).toBeInTheDocument();
  expect(screen.getByText('2 units')).toBeInTheDocument();
  expect(screen.getByText(/8 units across 1 recorded sale/)).toBeInTheDocument();
  fireEvent.click(screen.getByText('How this is calculated'));
  expect(screen.getByText(/Accuracy hasn't been validated for this business/)).toBeVisible();
});

it('refreshes the forecast period at UTC midnight', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-15T23:59:59Z'));
  const movements: InventoryMovement[] = [
    { id: 'old', itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku', quantityDelta: 10, action: 'receive', reason: 'Test', occurredAt: '2026-10-01T00:00:00Z', ownerId: 'owner', businessId: 'business', actorUserId: 'actor' },
    { id: 'sale', itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku', quantityDelta: -8, action: 'sell', reason: 'Test', occurredAt: '2026-11-14T00:00:00Z', ownerId: 'owner', businessId: 'business', actorUserId: 'actor' },
  ];
  render(<SalesForecast movements={movements} businessLoaded />);
  const formatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const range = (start: string, end: string) => formatter.formatRange(new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`)).replace(/\s+/g, ' ');
  expect(screen.getByText(`Estimated for ${range('2026-11-15', '2026-11-21')} (UTC)`)).toBeInTheDocument();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.getByText(`Estimated for ${range('2026-11-16', '2026-11-22')} (UTC)`)).toBeInTheDocument();
});

it('keeps demo sales separate from saved movements and returns to business data', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-15T12:00:00Z'));
  const movements: InventoryMovement[] = [
    { id: 'old', itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku', quantityDelta: 10, action: 'receive', reason: 'Test', occurredAt: '2026-10-01T00:00:00Z', ownerId: 'owner', businessId: 'business', actorUserId: 'actor' },
    { id: 'sale', itemId: 'item', itemName: 'Item', sku: 'sku', barcode: 'sku', quantityDelta: -8, action: 'sell', reason: 'Test', occurredAt: '2026-11-14T00:00:00Z', ownerId: 'owner', businessId: 'business', actorUserId: 'actor' },
  ];
  const original = structuredClone(movements);
  const { rerender, unmount } = render(<SalesForecast movements={movements} businessLoaded />);
  expect(screen.getByText('2 units')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Try demo data' }));
  expect(screen.getByText('Demo')).toBeInTheDocument();
  expect(screen.getByText('35 units')).toBeInTheDocument();
  expect(screen.getByText(/140 units across 28 demo sales/)).toBeInTheDocument();
  expect(screen.queryByText('2 units')).not.toBeInTheDocument();
  expect(movements).toEqual(original);
  rerender(<SalesForecast movements={[]} businessLoaded />);
  expect(screen.getByText('35 units')).toBeInTheDocument();
  rerender(<SalesForecast movements={movements} businessLoaded />);
  fireEvent.click(screen.getByRole('button', { name: 'Use business data' }));
  expect(screen.getByText('2 units')).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  unmount();
  render(<SalesForecast movements={movements} businessLoaded />);
  expect(screen.getByRole('button', { name: 'Try demo data' })).toBeInTheDocument();
});
