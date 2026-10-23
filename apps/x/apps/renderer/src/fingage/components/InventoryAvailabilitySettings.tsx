import { useState, type FormEvent } from 'react';
import { Check, MapPin, Plus, Trash2 } from 'lucide-react';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import type { InventoryItem } from '../types';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type CommitmentMutation = IPCChannels['fingage:availabilityCommitmentMutate']['req']['mutation'];

export function InventoryAvailabilitySettings({
  items,
  availability,
  availabilityIssue,
  onConfigure,
  onMutateCommitment,
}: {
  items: InventoryItem[];
  availability: Availability;
  availabilityIssue: string | null;
  onConfigure: (name: string) => Promise<void>;
  onMutateCommitment: (mutation: CommitmentMutation) => Promise<void>;
}) {
  const [locationName, setLocationName] = useState(availability.location?.name ?? '');
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [status, setStatus] = useState<'reserved' | 'committed'>('reserved');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saveLocation = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!locationName.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onConfigure(locationName.trim());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The inventory location could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const saveCommitment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsedQuantity = Number(quantity);
    if (!itemId || !Number.isInteger(parsedQuantity) || parsedQuantity <= 0) return;
    setSaving(true);
    setError(null);
    try {
      await onMutateCommitment({
        action: 'create',
        record: { id: crypto.randomUUID(), itemId, quantity: parsedQuantity, status },
      });
      setQuantity('1');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The inventory commitment could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const removeCommitment = async (id: string) => {
    setSaving(true);
    setError(null);
    try {
      await onMutateCommitment({ action: 'delete', id });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The inventory commitment could not be removed.');
    } finally {
      setSaving(false);
    }
  };

  const itemNames = new Map(items.map((item) => [item.id, item.name]));

  return (
    <section aria-label="Inventory availability settings" className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600">
          <MapPin size={17} />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-bold text-slate-900">Voice availability location</h2>
          <p className="mt-1 text-xs leading-5 text-slate-500">
            Support can look up saved on-hand stock by product name without a location. Configure a location to calculate availability after reserved and committed quantities.
          </p>
          <form onSubmit={(event) => void saveLocation(event)} className="mt-3 flex flex-col gap-2 sm:flex-row">
            <label className="sr-only" htmlFor="inventory-availability-location">Location name</label>
            <input
              id="inventory-availability-location"
              value={locationName}
              onChange={(event) => setLocationName(event.target.value)}
              maxLength={120}
              placeholder="Name this inventory location"
              className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={saving || !locationName.trim()}
              className="flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <Check size={14} />
              {availability.location ? 'Save location' : 'Configure location'}
            </button>
          </form>
          {availability.location && (
            <>
              <p className="mt-2 text-[11px] text-emerald-700">
                Configured: {availability.location.name} · {availability.location.id}
              </p>
              <form onSubmit={(event) => void saveCommitment(event)} className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_90px_130px_auto]">
                <label className="sr-only" htmlFor="inventory-commitment-item">Inventory item</label>
                <select
                  id="inventory-commitment-item"
                  value={itemId}
                  onChange={(event) => setItemId(event.target.value)}
                  required
                  className="min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="">Choose an item</option>
                  {items.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.sku})</option>)}
                </select>
                <label className="sr-only" htmlFor="inventory-commitment-quantity">Quantity</label>
                <input
                  id="inventory-commitment-quantity"
                  type="number"
                  min="1"
                  step="1"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                  required
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
                <label className="sr-only" htmlFor="inventory-commitment-status">Commitment status</label>
                <select
                  id="inventory-commitment-status"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as typeof status)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
                >
                  <option value="reserved">Reserved</option>
                  <option value="committed">Committed</option>
                </select>
                <button
                  type="submit"
                  disabled={saving || items.length === 0 || !itemId}
                  aria-label="Add inventory commitment"
                  className="flex items-center justify-center rounded-xl border border-indigo-200 px-3 py-2 text-indigo-700 hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus size={15} />
                </button>
              </form>
              {availability.commitments.length > 0 && (
                <ul className="mt-3 divide-y divide-slate-100">
                  {availability.commitments.map((commitment) => (
                    <li key={commitment.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <span className="min-w-0 truncate text-slate-700">
                        {itemNames.get(commitment.itemId) ?? 'Unknown item'} · {commitment.quantity} {commitment.status}
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        aria-label={`Remove ${commitment.status} quantity for ${itemNames.get(commitment.itemId) ?? 'item'}`}
                        onClick={() => void removeCommitment(commitment.id)}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {availabilityIssue && <p role="alert" className="mt-2 text-xs text-rose-700">{availabilityIssue}</p>}
          {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
        </div>
      </div>
    </section>
  );
}
