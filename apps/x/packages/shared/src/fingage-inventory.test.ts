import { describe, expect, it } from 'vitest';
import { reconcileLowStockActions } from './fingage-inventory.js';
import type { IPCChannels } from './ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;

const inventoryItem: BusinessSnapshot['inventoryItems'][number] = {
  id: 'inventory-1',
  name: 'Notebook',
  sku: 'NOTE-1',
  barcode: '000000000001',
  category: 'Office Supplies',
  inStock: 2,
  threshold: 4,
  unitPrice: 8,
  iconType: 'edit',
};

const alert: BusinessSnapshot['lowStockActions'][number] = {
  id: 'alert-1',
  name: 'Old name',
  sku: 'note-1',
  inStock: 10,
  threshold: 5,
  severity: 'low',
  category: 'Old category',
  unitCost: 7,
  supplier: 'Acme',
  suggestedReorder: 2,
};

describe('FinGage low-stock reconciliation', () => {
  it('removes alerts for absent or replenished SKUs and refreshes current inventory values', () => {
    expect(reconcileLowStockActions(
      [inventoryItem, { ...inventoryItem, id: 'inventory-2', sku: 'RESTOCKED', inStock: 10 }],
      [alert, { ...alert, id: 'orphan-alert', sku: 'DELETED-SKU' }],
    )).toEqual([{
      id: 'alert-1',
      name: 'Notebook',
      sku: 'NOTE-1',
      inStock: 2,
      threshold: 4,
      severity: 'low',
      category: 'Office Supplies',
      unitCost: 8,
      supplier: 'Acme',
      suggestedReorder: 6,
    }]);
  });

  it('creates a critical alert for a low-stock inventory item without a saved alert', () => {
    expect(reconcileLowStockActions(
      [{ ...inventoryItem, inStock: 0 }],
      [],
    )).toEqual([{
      id: 'alert-inventory-1',
      name: 'Notebook',
      sku: 'NOTE-1',
      inStock: 0,
      threshold: 4,
      severity: 'critical',
      category: 'Office Supplies',
      unitCost: 8,
      supplier: 'Unassigned supplier',
      suggestedReorder: 8,
    }]);
  });
});
