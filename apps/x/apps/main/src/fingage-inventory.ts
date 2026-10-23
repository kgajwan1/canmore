import { randomUUID } from 'node:crypto';
import { fingageInventory } from '@x/shared';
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
  const restockOrder = command.restockOrderId
    ? snapshot.restockOrders?.find((order) => order.id === command.restockOrderId)
    : undefined;
  if (command.restockOrderId && (!restockOrder || restockOrder.status !== 'ordered')) {
    throw new Error('This restock order is no longer available to receive.');
  }
  if (restockOrder && (command.action !== 'receive' || restockOrder.quantity !== command.quantity)) {
    throw new Error('The inventory movement does not match the restock order.');
  }

  const normalize = (value: string) => value.trim().toUpperCase();
  const normalizedBarcode = normalize(command.barcode);
  const matches = snapshot.inventoryItems.filter((item) => restockOrder
    ? normalize(item.sku) === normalize(restockOrder.sku)
    : normalize(item.barcode ?? '') === normalizedBarcode || normalize(item.sku) === normalizedBarcode);
  if (matches.length > 1) throw new Error('The inventory identifier matches more than one inventory item.');

  let item = matches[0];
  if (!item && restockOrder?.inventoryItem) {
    if (normalize(restockOrder.inventoryItem.sku) !== normalize(restockOrder.sku)) {
      throw new Error('The saved inventory details do not match the restock order.');
    }
    const savedItem = restockOrder.inventoryItem;
    if (snapshot.inventoryItems.some((entry) =>
      entry.id === savedItem.id || (savedItem.barcode && (
        normalize(entry.barcode ?? '') === normalize(savedItem.barcode) ||
        normalize(entry.sku) === normalize(savedItem.barcode)
      )) || normalize(entry.barcode ?? '') === normalize(savedItem.sku),
    )) {
      throw new Error('The saved restock item conflicts with an existing inventory identifier.');
    }
    item = { ...savedItem, inStock: 0 };
  }
  if (!item && restockOrder) {
    if (snapshot.inventoryItems.some((entry) =>
      normalize(entry.barcode ?? '') === normalize(restockOrder.sku),
    )) {
      throw new Error('The restock SKU conflicts with an existing inventory identifier.');
    }
    const lowStockAction = snapshot.lowStockActions.find((alert) =>
      normalize(alert.sku) === normalize(restockOrder.sku),
    );
    const categories = ['Office Supplies', 'Pantry', 'Packaging', 'IT Equipment', 'Hardware'] as const;
    const category = categories.find((candidate) => candidate === lowStockAction?.category) ?? 'Office Supplies';
    item = {
      id: `item-${randomUUID()}`,
      name: restockOrder.itemName,
      sku: restockOrder.sku,
      category,
      inStock: 0,
      threshold: lowStockAction?.threshold ?? 0,
      unitPrice: 0,
      iconType: 'box',
    };
  }
  if (!item) {
    throw new Error(`No inventory item matched barcode or SKU "${command.barcode}".`);
  }

  if (command.expectedOnHand !== undefined && command.expectedOnHand !== item.inStock) {
    throw new Error('The stock count changed since this edit was opened. Reload inventory and review the new count before saving.');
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
  const inventoryItems = matches.length > 0
    ? snapshot.inventoryItems.map((candidate) => candidate.id === item.id ? updatedItem : candidate)
    : [...snapshot.inventoryItems, updatedItem];
  const lowStockActions = fingageInventory.reconcileLowStockActions(
    inventoryItems,
    snapshot.lowStockActions,
  );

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
