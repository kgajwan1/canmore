import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { matchesFinGageSearch, normalizeFinGageSearch } from './fingage-search.js';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type AvailabilityMutation = IPCChannels['fingage:availabilityCommitmentMutate']['req']['mutation'];
type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type AvailabilityResult = IPCChannels['fingage:availabilityRead']['res'];

export function applyFinGageAvailabilityMutation(
  availability: Availability,
  inventory: BusinessSnapshot['inventoryItems'],
  mutation: AvailabilityMutation,
): Availability {
  if (!availability.location) throw new Error('Configure an inventory location before adding commitments.');

  const next = structuredClone(availability);
  if (mutation.action === 'delete') {
    const index = next.commitments.findIndex((record) => record.id === mutation.id);
    if (index < 0) throw new Error(`Inventory commitment ${mutation.id} does not exist.`);
    next.commitments.splice(index, 1);
    return next;
  }

  if (!inventory.some((item) => item.id === mutation.record.itemId)) {
    throw new Error('The inventory commitment must reference an item in this business.');
  }
  if (mutation.action === 'create') {
    if (next.commitments.some((record) => record.id === mutation.record.id)) {
      throw new Error(`Inventory commitment ${mutation.record.id} already exists.`);
    }
    next.commitments.unshift(mutation.record);
    return next;
  }

  const index = next.commitments.findIndex((record) => record.id === mutation.record.id);
  if (index < 0) throw new Error(`Inventory commitment ${mutation.record.id} does not exist.`);
  next.commitments[index] = mutation.record;
  return next;
}

export function readFinGageAvailability(
  availability: Availability,
  inventory: BusinessSnapshot['inventoryItems'],
  locationId: string,
  query: string,
): AvailabilityResult {
  if (availability.location && availability.location.id !== locationId) {
    throw new Error('The requested inventory location is not configured for this business.');
  }

  const normalizedQuery = normalizeFinGageSearch(query);
  if (!normalizedQuery) throw new Error('An inventory item name or SKU is required.');
  const exactMatches = inventory.filter((item) =>
    normalizeFinGageSearch(item.sku) === normalizedQuery ||
    normalizeFinGageSearch(item.name) === normalizedQuery,
  );
  const matchedItems = exactMatches.length > 0
    ? exactMatches
    : inventory.filter((item) => matchesFinGageSearch([item.sku, item.name], query));
  if (matchedItems.length === 0) {
    return { status: 'not-found', location: availability.location, matches: [] };
  }

  const matches = matchedItems.map((item) => {
    const commitments = availability.commitments.filter((entry) => entry.itemId === item.id);
    const reserved = commitments
      .filter((entry) => entry.status === 'reserved')
      .reduce((total, entry) => total + entry.quantity, 0);
    const committed = commitments
      .filter((entry) => entry.status === 'committed')
      .reduce((total, entry) => total + entry.quantity, 0);
    return {
      id: item.id,
      name: item.name,
      sku: item.sku,
      onHand: item.inStock,
      reserved: availability.location ? reserved : null,
      committed: availability.location ? committed : null,
      available: availability.location ? item.inStock - reserved - committed : null,
    };
  });
  return {
    status: matches.length === 1 ? 'matched' : 'ambiguous',
    location: availability.location,
    matches,
  };
}
