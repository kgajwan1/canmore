import type { IPCChannels } from './ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type InventoryItem = BusinessSnapshot['inventoryItems'][number];
type LowStockActionItem = BusinessSnapshot['lowStockActions'][number];

export function reconcileLowStockActions(
  inventoryItems: InventoryItem[],
  lowStockActions: LowStockActionItem[],
): LowStockActionItem[] {
  const existingBySku = new Map<string, LowStockActionItem>();
  for (const alert of lowStockActions) {
    const sku = alert.sku.trim().toUpperCase();
    if (!existingBySku.has(sku)) existingBySku.set(sku, alert);
  }

  return inventoryItems.flatMap((item) => {
    if (item.inStock > item.threshold) return [];

    const previous = existingBySku.get(item.sku.trim().toUpperCase());
    return [{
      id: previous?.id ?? `alert-${item.id}`,
      name: item.name,
      sku: item.sku,
      inStock: item.inStock,
      threshold: item.threshold,
      severity: item.inStock === 0 ? 'critical' as const : 'low' as const,
      category: item.category,
      unitCost: item.unitPrice,
      supplier: previous?.supplier ?? 'Unassigned supplier',
      suggestedReorder: Math.max(item.threshold * 2 - item.inStock, item.threshold),
    }];
  });
}
