import type {
  BillItem,
  BusinessStats,
  InventoryItem,
  InvoiceItem,
  LowStockActionItem,
} from './types';

interface OperatingLedger {
  bills: BillItem[];
  inventoryItems: InventoryItem[];
  invoices: InvoiceItem[];
  lowStockActions: LowStockActionItem[];
}

export function deriveOperatingStats(
  stats: BusinessStats,
  { bills, inventoryItems, invoices, lowStockActions }: OperatingLedger,
): BusinessStats {
  const pendingBills = bills.filter((bill) => bill.status === 'pending');
  const outstandingInvoices = invoices.filter((invoice) => invoice.status !== 'paid');
  const totalRevenue = invoices
    .filter((invoice) => invoice.status === 'paid')
    .reduce((total, invoice) => total + invoice.amount, 0);
  const expectedIncome = outstandingInvoices.reduce((total, invoice) => total + invoice.amount, 0);
  const expectedExpenses = pendingBills.reduce((total, bill) => total + bill.amount, 0);
  const previousRevenue = Number.isFinite(stats.totalRevenue) ? stats.totalRevenue : 0;

  const revenueGrowthPct =
    previousRevenue <= 0 || totalRevenue === 0
      ? 0
      : ((totalRevenue - previousRevenue) / previousRevenue) * 100;

  return {
    ...stats,
    totalRevenue,
    revenueGrowthPct,
    pendingBillsTotal: expectedExpenses,
    pendingBillsCount: pendingBills.length,
    dueSoonBillsCount: pendingBills.filter((bill) => bill.isDueSoon).length,
    expectedIncome,
    expectedExpenses,
    projectedProfit: totalRevenue + expectedIncome - expectedExpenses,
    totalInventoryItems: inventoryItems.reduce((total, item) => total + item.inStock, 0),
    totalSkus: inventoryItems.length,
    lowStockAlertsCount: lowStockActions.length,
  };
}