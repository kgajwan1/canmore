import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ipc } from '@x/shared';
import { applyFinGageInventoryMovement } from './fingage-inventory.js';

const item = {
  id: 'product-1', name: 'Paper', sku: 'PAPER-1', barcode: '12345',
  category: 'Office Supplies' as const, inStock: 7, threshold: 2, unitPrice: 4,
  iconType: 'box' as const,
};
const order = {
  id: 'order-1', sku: item.sku, itemName: item.name, supplier: 'Supplier',
  quantity: 5, unitCost: 4, shippingMethod: 'Standard Ground' as const,
  status: 'ordered' as const, orderedAt: '2026-10-15T00:00:00.000Z', inventoryItem: item,
};
const command = {
  businessId: 'business-1', barcode: item.sku, action: 'receive' as const,
  quantity: 5, reason: 'Received order', restockOrderId: order.id,
};
function snapshot(includeItem = true) {
  const stats = Object.fromEntries(Object.keys(
    ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().shape.stats.shape,
  ).map((key) => [key, 0]));
  return ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().parse({
    stats, inventoryItems: includeItem ? [item] : [], restockOrders: [order],
    lowStockActions: [], invoices: [], bills: [], employees: [], deadlines: [],
  });
}

test('restock receipt increments the existing SKU without duplicating it', () => {
  const result = applyFinGageInventoryMovement(snapshot(), command, 'owner-1');
  assert.equal(result.snapshot.inventoryItems.length, 1);
  assert.equal(result.result.item.inStock, 12);
  assert.equal(result.result.restockOrder?.status, 'received');
});

test('missing SKU is restored from saved order details with only received stock', () => {
  const result = applyFinGageInventoryMovement(snapshot(false), command, 'owner-1');
  assert.equal(result.snapshot.inventoryItems.length, 1);
  assert.equal(result.result.item.id, item.id);
  assert.equal(result.result.item.inStock, 5);
  assert.equal(result.snapshot.stats.totalSkus, 1);
  assert.equal(result.result.movement.quantityDelta, 5);
  assert.throws(() => applyFinGageInventoryMovement(result.snapshot, command, 'owner-1'), /no longer available/);
});

test('existing order receipts resolve by saved SKU even if the barcode changed', () => {
  const current = snapshot();
  current.inventoryItems[0].barcode = '67890';
  const result = applyFinGageInventoryMovement(current, { ...command, barcode: '12345' }, 'owner-1');
  assert.equal(result.result.item.inStock, 12);
});

test('legacy orders without saved item details create a ledger item from the purchase order', () => {
  const current = snapshot(false);
  delete current.restockOrders![0].inventoryItem;
  current.lowStockActions.push({
    id: 'alert-1', name: 'Paper', sku: item.sku, inStock: 0, threshold: 2,
    severity: 'low', category: item.category, unitCost: 4, supplier: 'Supplier', suggestedReorder: 5,
  });
  const result = applyFinGageInventoryMovement(current, command, 'owner-1');
  assert.equal(result.snapshot.inventoryItems.length, 1);
  assert.equal(result.result.item.name, order.itemName);
  assert.equal(result.result.item.sku, order.sku);
  assert.equal(result.result.item.category, item.category);
  assert.equal(result.result.item.inStock, order.quantity);
  assert.equal(result.result.item.threshold, 2);
  assert.equal(result.result.item.unitPrice, 0);
});

test('legacy order does not create an SKU that conflicts with an existing barcode', () => {
  const current = snapshot(false);
  delete current.restockOrders![0].inventoryItem;
  current.inventoryItems.push({ ...item, id: 'other-item', sku: 'OTHER-SKU', barcode: order.sku });
  assert.throws(
    () => applyFinGageInventoryMovement(current, command, 'owner-1'),
    /conflicts with an existing inventory identifier/,
  );
});

test('missing item restoration rejects conflicting identifiers', () => {
  const current = snapshot(false);
  current.inventoryItems.push({ ...item, sku: 'OTHER-SKU' });
  assert.throws(() => applyFinGageInventoryMovement(current, command, 'owner-1'), /conflicts/);
});

test('absolute stock edits save the target count with an audited adjustment', () => {
  for (const target of [0, 5, 12]) {
    const current = snapshot();
    const result = applyFinGageInventoryMovement(current, {
      businessId: 'business-1', barcode: item.sku, action: 'adjust',
      quantity: target - item.inStock, expectedOnHand: item.inStock, reason: 'Stock count correction',
    }, 'owner-1', 'business-1');
    assert.equal(result.result.item.inStock, target);
    assert.equal(result.result.movement.quantityDelta, target - item.inStock);
    assert.equal(result.result.movement.action, 'adjust');
    assert.equal(result.result.movement.businessId, 'business-1');
    assert.equal(result.snapshot.inventoryMovements?.length, 1);
    assert.equal(current.inventoryItems[0].inStock, item.inStock);
  }
});

test('absolute stock edits reject stale counts without changing stock or audit history', () => {
  for (const expectedOnHand of [0, 6, 8]) {
    const current = snapshot();
    const before = structuredClone(current);
    assert.throws(() => applyFinGageInventoryMovement(current, {
      businessId: 'business-1', barcode: item.sku, action: 'adjust',
      quantity: 2, expectedOnHand, reason: 'Stale stock count correction',
    }, 'owner-1'), /stock count changed/);
    assert.deepEqual(current, before);
  }
});

test('absolute stock edits can start from a saved count of zero', () => {
  const current = snapshot();
  current.inventoryItems[0].inStock = 0;
  const result = applyFinGageInventoryMovement(current, {
    businessId: 'business-1', barcode: item.sku, action: 'adjust',
    quantity: 3, expectedOnHand: 0, reason: 'Stock count correction',
  }, 'owner-1');
  assert.equal(result.result.item.inStock, 3);
  assert.equal(result.result.movement.quantityDelta, 3);
});

test('stock edits validate the optional original count without changing legacy commands', () => {
  const schema = ipc.ipcSchemas['fingage:inventoryMovementCommit'].req;
  assert(schema.safeParse(command).success);
  assert.equal(schema.parse({ ...command, expectedOnHand: 0 }).expectedOnHand, 0);
  for (const expectedOnHand of [-1, 1.5, '7']) {
    assert.equal(schema.safeParse({ ...command, expectedOnHand }).success, false);
  }
  assert.equal(schema.safeParse({ ...command, action: 'adjust', quantity: 0 }).success, false);
});
