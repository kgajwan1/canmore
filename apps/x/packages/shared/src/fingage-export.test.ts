import { describe, expect, it } from 'vitest';
import { serializeFinGageExport } from './fingage-export.js';
import { ipcSchemas } from './ipc.js';
import type { IPCChannels } from './ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;

const snapshot: BusinessSnapshot = {
  profile: {
    businessName: 'Northwind Studio',
    taxId: 'EIN-TEST',
    billingEmail: 'billing@example.test',
    currency: 'USD',
    autoSync: false,
    emailAlerts: true,
  },
  stats: {
    totalRevenue: 100,
    revenueGrowthPct: 0,
    pendingBillsTotal: 10,
    pendingBillsCount: 1,
    dueSoonBillsCount: 0,
    expectedIncome: 0,
    expectedExpenses: 0,
    projectedProfit: 0,
    totalInventoryItems: 2,
    totalSkus: 1,
    lowStockAlertsCount: 0,
    totalMonthlyPayroll: 0,
    totalTaxesWithheld: 0,
    ytdTaxContributions: 0,
    annualTaxEstimate: 0,
  },
  inventoryItems: [],
  lowStockActions: [],
  invoices: [],
  bills: [{
    id: 'bill-1',
    vendor: 'A "Vendor"',
    category: 'Supplies',
    amount: 10,
    dueDate: '2026-10-15',
    isDueSoon: false,
    status: 'pending',
    accountNumber: '•••',
  }],
  employees: [],
  deadlines: [],
};

describe('FinGage data export', () => {
  it('requires a valid business scope for saved records', () => {
    expect(ipcSchemas['fingage:businessLoad'].res.shape.snapshot.safeParse(snapshot).success).toBe(true);
    expect(ipcSchemas['fingage:businessMutate'].req.safeParse({
      businessId: '',
      mutations: [{ entity: 'invoices', action: 'delete', id: 'invoice-1' }],
    }).success).toBe(false);
    expect(ipcSchemas['fingage:businessMutate'].req.safeParse({
      businessId: 'default',
      mutations: [
        { entity: 'bills', action: 'create', record: snapshot.bills[0] },
        { entity: 'bills', action: 'update', record: { ...snapshot.bills[0], status: 'paid' } },
        { entity: 'bills', action: 'delete', id: 'bill-1' },
      ],
    }).success).toBe(true);
    expect(ipcSchemas['fingage:businessMutate'].req.safeParse({
      businessId: 'default',
      mutations: [{ entity: 'bills', action: 'delete', id: '' }],
    }).success).toBe(false);
    expect(ipcSchemas['fingage:businessMutate'].req.safeParse({
      businessId: 'default',
      mutations: [{ entity: 'profile', action: 'delete', id: 'profile' }],
    }).success).toBe(false);
  });

  it('exports only the requested collection as escaped CSV', () => {
    const csv = serializeFinGageExport(snapshot, 'bills', 'csv');

    expect(csv).toContain('"recordType"');
    expect(csv).toContain('"A ""Vendor"""');
    expect(csv).not.toContain('inventoryItem');
  });

  it('neutralizes spreadsheet formulas in user-provided CSV text', () => {
    const unsafeSnapshot = {
      ...snapshot,
      bills: [{ ...snapshot.bills[0], vendor: '=2+2' }],
    };

    expect(serializeFinGageExport(unsafeSnapshot, 'bills', 'csv')).toContain('"\'=2+2"');
  });

  it('exports typed record rows as JSON', () => {
    const exported = JSON.parse(serializeFinGageExport(snapshot, 'all', 'json')) as {
      dataset: string;
      records: Array<{ recordType: string; id?: string }>;
    };

    expect(exported.dataset).toBe('all');
    expect(exported.records).toContainEqual(expect.objectContaining({ recordType: 'bill', id: 'bill-1' }));
    expect(exported.records).toContainEqual(expect.objectContaining({ recordType: 'profile' }));
  });
});
