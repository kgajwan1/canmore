import type { IPCChannels } from '@x/shared/dist/ipc.js';
import type { FinGageBusinessContextQuery } from '@x/shared/dist/rowboat-host.js';
import { matchesFinGageSearch } from './fingage-search.js';

type Snapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type Availability = IPCChannels['fingage:availabilityLoad']['res'];

const collections = [
  'inventoryItems', 'inventoryMovements', 'lowStockActions', 'restockOrders',
  'invoices', 'bills', 'employees', 'deadlines',
] as const;

const hiddenFields = new Set(['taxId', 'accountNumber', 'directDepositAccount', 'ownerId', 'actorUserId']);

function redact(record: unknown): unknown {
  if (Array.isArray(record)) return record.map(redact);
  if (record === null || typeof record !== 'object') return record;
  return Object.fromEntries(Object.entries(record)
    .filter(([key]) => !hiddenFields.has(key))
    .map(([key, value]) => [key, redact(value)]));
}

export function readFinGageBusinessRecords(
  snapshot: Snapshot,
  input: FinGageBusinessContextQuery,
  availability?: Availability,
) {
  let records: unknown[];
  if (input.entity === 'overview') {
    if (!availability) throw new Error('Inventory configuration could not be loaded.');
    records = [{
      profile: snapshot.profile ?? null,
      stats: snapshot.stats,
      recordCounts: Object.fromEntries(collections.map((entity) => [entity, (snapshot[entity] ?? []).length])),
      inventoryLocation: availability.location,
      inventoryCommitments: availability.commitments.length,
    }];
  } else if (input.entity === 'profile' || input.entity === 'stats') {
    const record = snapshot[input.entity];
    records = record ? [record] : [];
  } else if (input.entity === 'inventoryCommitments') {
    if (!availability) throw new Error('Inventory configuration could not be loaded.');
    records = availability.commitments;
  } else {
    records = snapshot[input.entity] ?? [];
  }

  const matches = records.map(redact).filter((record) => matchesFinGageSearch(record, input.query));
  const page = matches.slice(input.offset, input.offset + input.limit);
  const hasMore = input.offset + page.length < matches.length;
  return {
    entity: input.entity,
    totalRecords: records.length,
    totalMatches: matches.length,
    offset: input.offset,
    limit: input.limit,
    hasMore,
    nextOffset: hasMore ? input.offset + page.length : null,
    records: page,
  };
}
