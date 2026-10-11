import { randomUUID } from 'node:crypto';
import type { IPCChannels } from '@x/shared/dist/ipc.js';

type BusinessSnapshot = Omit<IPCChannels['fingage:businessSave']['req'], 'businessId'>;
type MovementCommand = IPCChannels['fingage:inventoryMovementCommit']['req'];
type MovementResult = IPCChannels['fingage:inventoryMovementCommit']['res'];

export function applyFinGageInventoryMovement(
  snapshot: BusinessSnapshot,
  command: MovementCommand,
  ownerId: string,
  businessId = 'default',
): { snapshot: BusinessSnapshot; result: MovementResult } {
  const normalizedBarcode = command.barcode.trim().toUpperCase();
  const matches = snapshot.inventoryItems.filter((item) =>
    item.barcode?.toUpperCase() === normalizedBarcode || item.sku.toUpperCase() === normalizedBarcode,
  );

  if (matches.length === 0) throw new Error(`No inventory item matched barcode or SKU "${command.barcode}".`);
  if (matches.length > 1) throw new Error(`Barcode or SKU "${command.barcode}" matches more than one inventory item.`);

  const item = matches[0];
  const quantityDelta = command.action === 'adjust'
    ? command.quantity
    : command.action === 'receive'
      ? command.quantity
      : -command.quantity;
  const updatedStock = item.inStock + quantityDelta;
  if (updatedStock < 0) throw new Error(`Stock cannot go below zero for ${item.name}.`);

  const updatedItem = {
    ...item,
    inStock: updatedStock,
    ...(command.action === 'receive' ? { lastRestocked: 'Just now' } : {}),
  };
  const inventoryItems = snapshot.inventoryItems.map((candidate) =>
    candidate.id === item.id ? updatedItem : candidate,
  );
  const existingAlert = snapshot.lowStockActions.find((alert) => alert.sku === item.sku);
  const lowStockActions = updatedStock > item.threshold
    ? snapshot.lowStockActions.filter((alert) => alert.sku !== item.sku)
    : existingAlert
      ? snapshot.lowStockActions.map((alert) => alert.sku === item.sku
        ? {
          ...alert,
          inStock: updatedStock,
          severity: updatedStock === 0 ? 'critical' as const : 'low' as const,
          suggestedReorder: Math.max(item.threshold * 2 - updatedStock, item.threshold),
        }
        : alert)
      : [{
        id: `alert-${item.id}`,
        name: item.name,
        sku: item.sku,
        inStock: updatedStock,
        threshold: item.threshold,
        severity: updatedStock === 0 ? 'critical' as const : 'low' as const,
        category: item.category,
        unitCost: item.unitPrice,
        supplier: 'Unassigned supplier',
        suggestedReorder: Math.max(item.threshold * 2 - updatedStock, item.threshold),
      }, ...snapshot.lowStockActions];

  const movement: MovementResult['movement'] = {
    id: randomUUID(),
    itemId: item.id,
    itemName: item.name,
    sku: item.sku,
    barcode: command.barcode.trim(),
    quantityDelta,
    action: command.action,
    reason: command.reason.trim(),
    occurredAt: new Date().toISOString(),
    ownerId,
    businessId,
    actorUserId: ownerId,
  };
  const updatedSnapshot: BusinessSnapshot = {
    ...snapshot,
    inventoryItems,
    lowStockActions,
    inventoryMovements: [movement, ...(snapshot.inventoryMovements ?? [])],
    stats: {
      ...snapshot.stats,
      totalInventoryItems: inventoryItems.reduce((total, entry) => total + entry.inStock, 0),
      totalSkus: inventoryItems.length,
      lowStockAlertsCount: lowStockActions.length,
    },
  };

  return {
    snapshot: updatedSnapshot,
    result: { item: updatedItem, lowStockActions, movement },
  };
}
