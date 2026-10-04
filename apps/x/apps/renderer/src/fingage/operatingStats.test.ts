import { describe, expect, it } from 'vitest';
import { deriveOperatingStats } from './operatingStats';
import type { BusinessStats } from './types';

const initialStats: BusinessStats = {
  totalRevenue: 999,
  revenueGrowthPct: 12,
  pendingBillsTotal: 999,
  pendingBillsCount: 99,
  dueSoonBillsCount: 99,
  expectedIncome: 999,
  expectedExpenses: 999,
  projectedProfit: 999,
  totalInventoryItems: 999,
  totalSkus: 99,
  lowStockAlertsCount: 99,
  totalMonthlyPayroll: 1000,
  totalTaxesWithheld: 100,
  ytdTaxContributions: 200,
  annualTaxEstimate: 500,
};

describe('deriveOperatingStats', () => {
  it('derives operating totals from inventory, invoices, bills, and alerts', () => {
    const stats = deriveOperatingStats({
      ...initialStats,
      totalRevenue: 80,
    }, {
      inventoryItems: [
        { id: 'inv-1', name: 'Paper', sku: 'PAPER', category: 'Office Supplies', inStock: 3, threshold: 1, unitPrice: 5, iconType: 'print' },
        { id: 'inv-2', name: 'Mouse', sku: 'MOUSE', category: 'IT Equipment', inStock: 2, threshold: 1, unitPrice: 10, iconType: 'mouse' },
      ],
      lowStockActions: [{ id: 'alert-1', name: 'Mouse', sku: 'MOUSE', inStock: 2, threshold: 3, severity: 'low', category: 'IT Equipment', unitCost: 10, supplier: 'Acme', suggestedReorder: 5 }],
      invoices: [
        { id: 'paid', client: 'Acme', initial: 'A', amount: 100, dueDateText: 'Paid', dueDate: '2026-09-01', isOverdue: false, status: 'paid', avatarColor: 'primary', invoiceNumber: 'INV-1' },
        { id: 'open', client: 'Globex', initial: 'G', amount: 40, dueDateText: 'Due soon', dueDate: '2026-10-01', isOverdue: false, status: 'due', avatarColor: 'secondary', invoiceNumber: 'INV-2' },
      ],
      bills: [
        { id: 'pending', vendor: 'Supplier', category: 'Supplies', amount: 30, dueDate: '2026-10-01', isDueSoon: true, status: 'pending', accountNumber: 'SUP-1' },
        { id: 'paid', vendor: 'Landlord', category: 'Rent', amount: 20, dueDate: '2026-09-01', isDueSoon: false, status: 'paid', accountNumber: 'RENT-1' },
      ],
    });

    expect(stats).toMatchObject({
      totalRevenue: 100,
      revenueGrowthPct: 25,
      pendingBillsTotal: 30,
      pendingBillsCount: 1,
      dueSoonBillsCount: 1,
      expectedIncome: 40,
      expectedExpenses: 30,
      projectedProfit: 110,
      totalInventoryItems: 5,
      totalSkus: 2,
      lowStockAlertsCount: 1,
      totalMonthlyPayroll: 1000,
    });
  });

  it('calculates revenue growth from the last period baseline rather than a stale placeholder', () => {
    const stats = deriveOperatingStats({
      ...initialStats,
      totalRevenue: 80,
      revenueGrowthPct: 12,
    }, {
      inventoryItems: [],
      lowStockActions: [],
      invoices: [
        { id: 'paid', client: 'Acme', initial: 'A', amount: 100, dueDateText: 'Paid', dueDate: '2026-09-01', isOverdue: false, status: 'paid', avatarColor: 'primary', invoiceNumber: 'INV-1' },
      ],
      bills: [],
    });

    expect(stats.revenueGrowthPct).toBe(25);
  });
});