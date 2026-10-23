import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ipc } from '@x/shared';
import { FinGageBusinessContextQuerySchema } from '@x/shared/dist/rowboat-host.js';
import { readFinGageBusinessRecords } from './fingage-business-context.js';

type Snapshot = NonNullable<ReturnType<typeof ipc.ipcSchemas['fingage:businessLoad']['res']['parse']>['snapshot']>;
const item = {
  id: 'paper-1', name: 'Premium A4 Printer Paper', sku: 'PPR-A4-001',
  category: 'Office Supplies' as const, inStock: 36, threshold: 5, unitPrice: 8, iconType: 'print' as const,
};
const snapshot: Snapshot = {
  profile: { businessName: 'Example Business', taxId: 'private-tax-id', billingEmail: 'billing@example.test', currency: 'USD', autoSync: false, emailAlerts: false },
  stats: {
    totalRevenue: 120, revenueGrowthPct: 0, pendingBillsTotal: 10, pendingBillsCount: 1,
    dueSoonBillsCount: 0, expectedIncome: 120, expectedExpenses: 10, projectedProfit: 110,
    totalInventoryItems: 36, totalSkus: 1, lowStockAlertsCount: 0, totalMonthlyPayroll: 90,
    totalTaxesWithheld: 10, ytdTaxContributions: 10, annualTaxEstimate: 120,
  },
  inventoryItems: [item],
  inventoryMovements: [{ id: 'movement-1', itemId: item.id, itemName: item.name, sku: item.sku, barcode: item.sku, quantityDelta: 36, action: 'receive', reason: 'Supplier delivery', occurredAt: '2026-10-21T00:00:00.000Z', ownerId: 'private-owner', businessId: 'business-a', actorUserId: 'private-actor' }],
  lowStockActions: [{ id: 'low-1', name: 'Notebook', sku: 'NOTE-1', inStock: 1, threshold: 5, severity: 'low', category: 'Office Supplies', unitCost: 2, supplier: 'Example Supplies', suggestedReorder: 4 }],
  restockOrders: [{ id: 'restock-1', sku: item.sku, itemName: item.name, supplier: 'Example Supplies', quantity: 36, unitCost: 8, shippingMethod: 'Standard Ground', status: 'received', orderedAt: '2026-10-20', inventoryItem: item }],
  invoices: [{ id: 'invoice-1', client: 'Example Client', initial: 'E', amount: 120, dueDateText: 'Tomorrow', dueDate: '2026-10-22', isOverdue: false, status: 'due', avatarColor: 'primary', invoiceNumber: 'INV-001', items: ['A4 paper'] }],
  bills: [{ id: 'bill-1', vendor: 'Example Supplies', category: 'Office', amount: 10, dueDate: '2026-10-22', isDueSoon: false, status: 'pending', accountNumber: 'private-bank-account' }],
  employees: [{ id: 'employee-1', name: 'Alex Example', role: 'Manager', initials: 'AE', badgeColor: 'primary', grossPay: 100, taxDeduction: 10, netPay: 90, payDate: '2026-10-31', directDepositAccount: 'private-payroll-account', taxBreakdown: { federal: 5, state: 2, fica: 2, medicare: 1 } }],
  deadlines: [{ id: 'deadline-1', title: 'Payroll filing', subtitle: 'Monthly', month: 'Oct', day: '31', status: 'upcoming' }],
};
const availability = { location: null, commitments: [{ id: 'commitment-1', itemId: item.id, quantity: 2, status: 'reserved' as const }] };
const query = (entity: string, extra = {}) => FinGageBusinessContextQuerySchema.parse({ entity, ...extra });

test('business discovery resolves A4 paper by name without a SKU or a configured location', () => {
  for (const name of ['A4 paper', 'paper A4', 'PPR-A4-001']) {
    const result = readFinGageBusinessRecords(snapshot, query('inventoryItems', { query: name }));
    assert.equal(result.totalMatches, 1);
    assert.deepEqual(result.records, [item]);
  }
  assert.equal(readFinGageBusinessRecords(snapshot, query('inventoryItems', { query: 'A3 paper' })).totalMatches, 0);
});

test('all saved business collections are discoverable through the typed context query', () => {
  for (const entity of FinGageBusinessContextQuerySchema.shape.entity.options) {
    const result = readFinGageBusinessRecords(snapshot, query(entity), availability);
    assert.equal(result.records.length, 1, entity);
    assert.equal(result.hasMore, false, entity);
  }
  const result = readFinGageBusinessRecords(snapshot, query('invoices', { query: 'example INV-001' }));
  assert.equal(result.totalMatches, 1);
});

test('context pagination does not silently truncate records or imply page totals are business totals', () => {
  const inventoryItems = Array.from({ length: 55 }, (_, index) => ({ ...item, id: `item-${index}` }));
  const data = { ...snapshot, inventoryItems };
  for (const [offset, count, hasMore] of [[0, 20, true], [20, 20, true], [40, 15, false]] as const) {
    const page = readFinGageBusinessRecords(data, query('inventoryItems', { offset }));
    assert.equal(page.totalRecords, 55);
    assert.equal(page.totalMatches, 55);
    assert.equal(page.records.length, count);
    assert.equal(page.hasMore, hasMore);
    assert.equal(page.nextOffset, hasMore ? offset + count : null);
  }
});

test('context omits tax, bank, and actor identifiers without mutating records or hiding payroll amounts', () => {
  const serialized = ['overview', 'profile', 'bills', 'employees', 'inventoryMovements']
    .map((entity) => JSON.stringify(readFinGageBusinessRecords(snapshot, query(entity), availability))).join('');
  for (const value of ['private-tax-id', 'private-bank-account', 'private-payroll-account', 'private-owner', 'private-actor']) {
    assert.ok(!serialized.includes(value), value);
  }
  assert.ok(serialized.includes('"grossPay":100'));
  assert.equal(snapshot.profile?.taxId, 'private-tax-id');
  assert.equal(snapshot.employees[0]?.directDepositAccount, 'private-payroll-account');
  assert.equal(readFinGageBusinessRecords(snapshot, query('employees', { query: 'private-payroll-account' })).totalMatches, 0);
});

test('overview uses saved summaries and records the absence of a configured inventory location', () => {
  const overview = readFinGageBusinessRecords(snapshot, query('overview'), availability);
  assert.deepEqual(overview.records, [{
    profile: { businessName: 'Example Business', billingEmail: 'billing@example.test', currency: 'USD', autoSync: false, emailAlerts: false },
    stats: snapshot.stats,
    recordCounts: { inventoryItems: 1, inventoryMovements: 1, lowStockActions: 1, restockOrders: 1, invoices: 1, bills: 1, employees: 1, deadlines: 1 },
    inventoryLocation: null,
    inventoryCommitments: 1,
  }]);
  assert.throws(() => readFinGageBusinessRecords(snapshot, query('overview')), /configuration could not be loaded/);
});
