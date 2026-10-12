import { randomUUID } from 'node:crypto';
import type { IPCChannels } from '@x/shared/dist/ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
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
  const restockOrder = command.restockOrderId
    ? snapshot.restockOrders?.find((order) => order.id === command.restockOrderId)
    : undefined;
  if (command.restockOrderId && (!restockOrder || restockOrder.status !== 'ordered')) {
    throw new Error('This restock order is no longer available to receive.');
  }
  if (restockOrder && (command.action !== 'receive' || restockOrder.sku !== item.sku || restockOrder.quantity !== command.quantity)) {
    throw new Error('The inventory movement does not match the restock order.');
  }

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

  const occurredAt = new Date().toISOString();
  const restockOrders = restockOrder
    ? snapshot.restockOrders?.map((order) => order.id === restockOrder.id
      ? { ...order, status: 'received' as const, receivedAt: occurredAt }
      : order)
    : snapshot.restockOrders;
  const movement: MovementResult['movement'] = {
    id: randomUUID(),
    itemId: item.id,
    itemName: item.name,
    sku: item.sku,
    barcode: command.barcode.trim(),
    quantityDelta,
    action: command.action,
    reason: command.reason.trim(),
    occurredAt,
    ownerId,
    businessId,
    actorUserId: ownerId,
  };
  const updatedSnapshot: BusinessSnapshot = {
    ...snapshot,
    inventoryItems,
    lowStockActions,
    restockOrders,
    inventoryMovements: [movement, ...(snapshot.inventoryMovements ?? [])],
    stats: {
      ...snapshot.stats,
      totalInventoryItems: inventoryItems.reduce((total, entry) => total + entry.inStock, 0),
      totalSkus: inventoryItems.length,
      lowStockAlertsCount: lowStockActions.length,
    },
  };

  const updatedRestockOrder = restockOrder
    ? restockOrders?.find((order) => order.id === restockOrder.id)
    : undefined;
  return {
    snapshot: updatedSnapshot,
    result: {
      item: updatedItem,
      lowStockActions,
      movement,
      ...(updatedRestockOrder ? { restockOrder: updatedRestockOrder } : {}),
    },
  };
}
