import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { createFinGageSupportService, createFinGageSupportAvailabilityHandler, createFinGageSupportBusinessContextHandler } from './fingage-support.js';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type Snapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;

function fixture(initialOwnerId = 'signed-in-user', databaseConfigured = false) {
  let ownerId = initialOwnerId;
  let pathOwnerId: string | undefined;
  let pathBusinessId: string | undefined;
  let time = 0;
  const localReads: string[] = [];
  const databaseReads: string[][] = [];
  const snapshotReads: string[][] = [];
  let snapshotFailure = false;
  const availability: Availability = {
    location: { id: 'location-1', name: 'Main warehouse' },
    commitments: [{ id: 'reservation-1', itemId: 'item-1', quantity: 2, status: 'reserved' }],
  };
  const inventoryItems: Snapshot['inventoryItems'] = [{
    id: 'item-1', name: 'Notebook', sku: 'NOTE-1', category: 'Office Supplies',
    inStock: 10, threshold: 2, unitPrice: 8, iconType: 'box',
  }];
  const snapshot = { inventoryItems, invoices: [{ id: 'invoice-1', client: 'Example Client', amount: 120 }] } as Snapshot;
  const service = createFinGageSupportService({
    resolveOwnerId: async () => ownerId,
    resolveBusinessPath: async (businessId) => ({
      ownerId: pathOwnerId ?? ownerId,
      businessId: pathBusinessId ?? businessId,
      filePath: `${ownerId}/${businessId}.json`,
    }),
    isDatabaseConfigured: () => databaseConfigured,
    loadBusinessSnapshot: async (...args) => {
      snapshotReads.push(args);
      if (snapshotFailure) throw new Error('database unavailable');
      return snapshot;
    },
    loadAvailability: async () => availability,
    readInventoryAvailability: async (...args) => {
      databaseReads.push(args);
      return { status: 'not-found', location: availability.location, matches: [] };
    },
    loadLocalSnapshot: async (filePath) => {
      localReads.push(filePath);
      return snapshot;
    },
    loadLocalAvailability: async (filePath) => {
      localReads.push(filePath);
      return availability;
    },
    now: () => time,
  });
  return {
    service, availability, localReads, databaseReads, snapshotReads,
    failSnapshot: () => { snapshotFailure = true; },
    setOwner: (value: string) => { ownerId = value; },
    setPathScope: (owner: string, business: string) => {
      pathOwnerId = owner;
      pathBusinessId = business;
    },
    advance: (milliseconds: number) => { time += milliseconds; },
  };
}

for (const ownerId of ['local', 'signed-in-user']) {
  test(`local availability reads the scoped sidecar for ${ownerId}`, async () => {
    const { service, localReads } = fixture(ownerId);
    await service.setContext('session-1', 'business-a');
    const result = await service.readAvailability('session-1', 'NOTE-1');
    assert.ok('status' in result);
    assert.equal(result.status, 'matched');
    assert.equal(result.matches[0]?.available, 8);
    assert.deepEqual(localReads, [`${ownerId}/business-a.json`, `${ownerId}/business-a.json`]);
  });
}

test('local reads reject a changed owner or business before reading files', async () => {
  for (const [ownerId, businessId] of [['other-user', 'business-a'], ['signed-in-user', 'business-b']]) {
    const { service, setPathScope, localReads } = fixture();
    await service.setContext('session-1', 'business-a');
    setPathScope(ownerId, businessId);
    await assert.rejects(service.readAvailability('session-1', 'NOTE-1'), /business scope has changed/);
    assert.deepEqual(localReads, []);
  }
});

test('sessions can refresh their context but cannot switch business', async () => {
  const { service, databaseReads } = fixture('signed-in-user', true);
  await service.setContext('session-a', 'business-a');
  await service.setContext('session-a', 'business-a');
  await assert.rejects(service.setContext('session-a', 'business-b'), /new support session/);
  await service.setContext('session-b', 'business-b');
  await service.readAvailability('session-a', 'NOTE-1');
  await service.readAvailability('session-b', 'NOTE-1');
  assert.deepEqual(databaseReads, [
    ['signed-in-user', 'business-a', 'location-1', 'NOTE-1'],
    ['signed-in-user', 'business-b', 'location-1', 'NOTE-1'],
  ]);
});

test('an owner change cannot read or rebind an existing support session', async () => {
  const { service, setOwner, localReads } = fixture();
  await service.setContext('session-1', 'business-a');
  setOwner('other-user');
  await assert.rejects(service.readAvailability('session-1', 'NOTE-1'), /no longer authorized/);
  await assert.rejects(service.setContext('session-1', 'business-a'), /new support session/);
  assert.deepEqual(localReads, []);
});

test('expired scopes remain bound and can only be refreshed for the same business', async () => {
  const { service, advance } = fixture();
  assert.ok('error' in await service.readAvailability('missing-session', 'NOTE-1'));
  await service.setContext('session-1', 'business-a');
  advance(12 * 60 * 60 * 1000 + 1);
  assert.ok('error' in await service.readAvailability('session-1', 'NOTE-1'));
  await assert.rejects(service.setContext('session-1', 'business-b'), /new support session/);
  await service.setContext('session-1', 'business-a');
  const refreshed = await service.readAvailability('session-1', 'NOTE-1');
  assert.ok('status' in refreshed);
  assert.equal(refreshed.status, 'matched');
});

test('desktop capability reads stock through the bound session and validates its payload', async () => {
  const { service } = fixture();
  const handler = createFinGageSupportAvailabilityHandler(service.readAvailability);
  await service.setContext('session-1', 'business-a');
  const result = await handler({ sessionId: 'session-1', query: ' NOTE-1 ' });
  assert.ok('status' in result);
  assert.equal(result.status, 'matched');
  assert.equal(result.location?.name, 'Main warehouse');
  assert.equal(result.matches[0]?.available, 8);
  assert.ok('error' in await handler({ sessionId: 'unknown-session', query: 'NOTE-1' }));
  for (const payload of [
    null,
    { query: 'NOTE-1' },
    { sessionId: 'session-1', query: '' },
    { sessionId: 'session-1', query: 'NOTE-1', businessId: 'business-b' },
  ]) {
    await assert.rejects(handler(payload));
  }
});

test('desktop capability preserves owner authorization and database errors', async () => {
  const { service, setOwner, databaseReads } = fixture('signed-in-user', true);
  const handler = createFinGageSupportAvailabilityHandler(service.readAvailability);
  await service.setContext('session-1', 'business-a');
  await handler({ sessionId: 'session-1', query: 'NOTE-1' });
  assert.deepEqual(databaseReads, [['signed-in-user', 'business-a', 'location-1', 'NOTE-1']]);
  setOwner('other-owner');
  await assert.rejects(handler({ sessionId: 'session-1', query: 'NOTE-1' }), /no longer authorized/);
  assert.equal(databaseReads.length, 1);

  const failingHandler = createFinGageSupportAvailabilityHandler(async () => {
    throw new Error('database unavailable');
  });
  await assert.rejects(failingHandler({ sessionId: 'session-1', query: 'NOTE-1' }), /database unavailable/);
});

test('database stock reads are not blocked by an unconfigured location', async () => {
  const { service, availability, databaseReads } = fixture('signed-in-user', true);
  availability.location = null;
  await service.setContext('session-1', 'business-a');
  assert.deepEqual(await service.readAvailability('session-1', 'Notebook'), {
    status: 'not-found', location: null, matches: [],
  });
  assert.deepEqual(databaseReads, [['signed-in-user', 'business-a', '', 'Notebook']]);
});

test('local stock reports on-hand without requiring a location or a SKU', async () => {
  const { service, availability } = fixture();
  availability.location = null;
  await service.setContext('session-1', 'business-a');
  const result = await service.readAvailability('session-1', 'Notebook');
  assert.ok('matches' in result);
  assert.equal(result.matches[0]?.onHand, 10);
  assert.equal(result.matches[0]?.available, null);
});

for (const database of [false, true]) {
  test(`business context reads fresh scoped ${database ? 'database' : 'local'} records`, async () => {
    const { service, snapshotReads, localReads } = fixture('signed-in-user', database);
    const handler = createFinGageSupportBusinessContextHandler(service.readBusinessContext);
    await service.setContext('session-1', 'business-a');
    await service.setContext('session-2', 'business-b');
    const result = await handler({ sessionId: 'session-1', entity: 'inventoryItems', query: 'Notebook' }) as { source: string; records: unknown[] };
    assert.equal(result.source, database ? 'postgres' : 'local');
    assert.equal(result.records.length, 1);
    await handler({ sessionId: 'session-2', entity: 'invoices' });
    if (database) {
      assert.deepEqual(snapshotReads, [['signed-in-user', 'business-a'], ['signed-in-user', 'business-b']]);
      assert.deepEqual(localReads, []);
    } else {
      assert.deepEqual(localReads, ['signed-in-user/business-a.json', 'signed-in-user/business-b.json']);
      assert.deepEqual(snapshotReads, []);
    }
  });
}

test('business context rejects expired sessions, owner changes, and caller-supplied scope', async () => {
  const { service, snapshotReads, advance, setOwner } = fixture('signed-in-user', true);
  const handler = createFinGageSupportBusinessContextHandler(service.readBusinessContext);
  const payload = { sessionId: 'session-1', entity: 'invoices' };
  await service.setContext('session-1', 'business-a');
  for (const extra of [{ businessId: 'other' }, { ownerId: 'other' }, { sql: 'SELECT *' }, { limit: 51 }]) {
    await assert.rejects(handler({ ...payload, ...extra }));
  }
  advance(12 * 60 * 60 * 1000 + 1);
  assert.ok('error' in await service.readBusinessContext('session-1', { entity: 'invoices' }));
  await service.setContext('session-1', 'business-a');
  setOwner('other');
  await assert.rejects(handler(payload), /no longer authorized/);
  assert.deepEqual(snapshotReads, []);
});

test('business context preserves local scope checks and database failures without fallback', async () => {
  const local = fixture();
  await local.service.setContext('session-1', 'business-a');
  local.setPathScope('signed-in-user', 'other-business');
  await assert.rejects(local.service.readBusinessContext('session-1', { entity: 'invoices' }), /scope has changed/);
  assert.deepEqual(local.localReads, []);
  const database = fixture('signed-in-user', true);
  await database.service.setContext('session-1', 'business-a');
  database.failSnapshot();
  await assert.rejects(database.service.readBusinessContext('session-1', { entity: 'invoices' }), /database unavailable/);
  assert.deepEqual(database.localReads, []);
});
