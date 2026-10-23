import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ipc } from '@x/shared';
import { applyFinGageAvailabilityMutation, readFinGageAvailability } from './fingage-availability.js';

const item = {
  id: 'item-1',
  name: 'Desk Chair',
  sku: 'CHAIR-1',
  category: 'Hardware' as const,
  inStock: 10,
  threshold: 2,
  unitPrice: 99,
  iconType: 'box' as const,
};
const location = { id: 'location-1', name: 'Main warehouse' };

function availability() {
  return ipc.ipcSchemas['fingage:availabilityLoad'].res.parse({
    location,
    commitments: [
      { id: 'reservation-1', itemId: item.id, quantity: 2, status: 'reserved' },
      { id: 'commitment-1', itemId: item.id, quantity: 3, status: 'committed' },
    ],
  });
}

test('availability subtracts reserved and committed quantities for a unique SKU match', () => {
  const result = readFinGageAvailability(availability(), [item], location.id, item.sku);
  assert.equal(result.status, 'matched');
  assert.equal(result.location?.id, location.id);
  assert.deepEqual(result.matches[0], {
    id: item.id,
    name: item.name,
    sku: item.sku,
    onHand: 10,
    reserved: 2,
    committed: 3,
    available: 5,
  });
});

test('unconfigured stock still reports on-hand without guessing available quantities', () => {
  const unconfigured = readFinGageAvailability({ location: null, commitments: [] }, [item], '', item.name);
  assert.equal(unconfigured.status, 'matched');
  assert.equal(unconfigured.location, null);
  assert.deepEqual(unconfigured.matches[0], {
    id: item.id, name: item.name, sku: item.sku, onHand: 10,
    reserved: null, committed: null, available: null,
  });
  assert.doesNotThrow(() => ipc.ipcSchemas['fingage:availabilityRead'].res.parse(unconfigured));
});

test('ambiguous inventory lookups and mismatched locations do not guess availability', () => {
  const ambiguous = readFinGageAvailability(availability(), [
    item,
    { ...item, id: 'item-2', name: 'Desk Chair Large', sku: 'CHAIR-2' },
  ], location.id, 'Chair');
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.matches.length, 2);
  assert.throws(
    () => readFinGageAvailability(availability(), [item], 'other-location', item.sku),
    /not configured for this business/,
  );
});

test('common product names resolve without a SKU, including different word order', () => {
  const paper = { ...item, name: 'Premium A4 Printer Paper', sku: 'PPR-A4-001' };
  for (const query of ['A4 paper', 'paper a4', 'PPR-A4-001', 'a4 PAPER']) {
    const result = readFinGageAvailability({ location: null, commitments: [] }, [paper], '', query);
    assert.equal(result.status, 'matched');
    assert.equal(result.matches[0]?.name, paper.name);
    assert.equal(result.matches[0]?.onHand, 10);
    assert.equal(result.matches[0]?.available, null);
  }
  const missing = readFinGageAvailability({ location: null, commitments: [] }, [paper], '', 'A3 paper');
  assert.equal(missing.status, 'not-found');
  assert.deepEqual(missing.matches, []);
  const ambiguous = readFinGageAvailability({ location: null, commitments: [] }, [
    paper, { ...paper, id: 'second', sku: 'PPR-A4-002', name: 'A4 Recycled Paper' },
  ], '', 'A4 paper');
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(ambiguous.matches.length, 2);
  assert.throws(() => readFinGageAvailability({ location: null, commitments: [] }, [paper], '', '---'), /name or SKU/);
});

test('commitments require a configured location and a business inventory item', () => {
  assert.throws(() => applyFinGageAvailabilityMutation(
    { location: null, commitments: [] },
    [item],
    { action: 'create', record: { id: 'r-1', itemId: item.id, quantity: 1, status: 'reserved' } },
  ), /Configure an inventory location/);
  assert.throws(() => applyFinGageAvailabilityMutation(
    availability(),
    [item],
    { action: 'create', record: { id: 'r-2', itemId: 'other-item', quantity: 1, status: 'reserved' } },
  ), /must reference an item/);
});
