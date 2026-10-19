import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { createFinGageSupportService } from './fingage-support.js';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type Snapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;

function fixture(initialOwnerId = 'signed-in-user', databaseConfigured = false) {
  let ownerId = initialOwnerId;
  let pathOwnerId: string | undefined;
  let pathBusinessId: string | undefined;
  let time = 0;
  const localReads: string[] = [];
  const databaseReads: string[][] = [];
  const availability: Availability = {
    location: { id: 'location-1', name: 'Main warehouse' },
    commitments: [{ id: 'reservation-1', itemId: 'item-1', quantity: 2, status: 'reserved' }],
  };
  const inventoryItems: Snapshot['inventoryItems'] = [{
    id: 'item-1', name: 'Notebook', sku: 'NOTE-1', category: 'Office Supplies',
    inStock: 10, threshold: 2, unitPrice: 8, iconType: 'box',
  }];
  const service = createFinGageSupportService({
    resolveOwnerId: async () => ownerId,
    resolveBusinessPath: async (businessId) => ({
      ownerId: pathOwnerId ?? ownerId,
      businessId: pathBusinessId ?? businessId,
      filePath: `${ownerId}/${businessId}.json`,
    }),
    isDatabaseConfigured: () => databaseConfigured,
    loadAvailability: async () => availability,
    readInventoryAvailability: async (...args) => {
      databaseReads.push(args);
      return { status: 'not-found', location: availability.location, matches: [] };
    },
    loadLocalSnapshot: async (filePath) => {
      localReads.push(filePath);
      return { inventoryItems } as Snapshot;
    },
    loadLocalAvailability: async (filePath) => {
      localReads.push(filePath);
      return availability;
    },
    now: () => time,
  });
  return {
    service, availability, localReads, databaseReads,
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

test('database availability reports an unconfigured location without a stock read', async () => {
  const { service, availability, databaseReads } = fixture('signed-in-user', true);
  availability.location = null;
  await service.setContext('session-1', 'business-a');
  assert.deepEqual(await service.readAvailability('session-1', 'NOTE-1'), {
    status: 'not-configured', location: null, matches: [],
  });
  assert.deepEqual(databaseReads, []);
});
