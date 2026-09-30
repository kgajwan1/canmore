import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';

describe('FinGage persisted business data', () => {
  beforeEach(() => {
    const snapshot = {
      profile: {
        businessName: 'Northwind Studio',
        taxId: 'EIN 12-3456789',
        billingEmail: 'finance@northwind.example',
        currency: 'USD ($)',
        autoSync: true,
        emailAlerts: true,
      },
      stats: {
        totalRevenue: 1000,
        revenueGrowthPct: 10,
        pendingBillsTotal: 50,
        pendingBillsCount: 1,
        dueSoonBillsCount: 0,
        expectedIncome: 200,
        expectedExpenses: 80,
        projectedProfit: 120,
        totalInventoryItems: 3,
        totalSkus: 2,
        lowStockAlertsCount: 0,
        totalMonthlyPayroll: 4000,
        totalTaxesWithheld: 150,
        ytdTaxContributions: 300,
        annualTaxEstimate: 1000,
      },
      inventoryItems: [
        {
          id: 'inventory-1',
          name: 'Notebook',
          sku: 'NOTE-1',
          category: 'Office Supplies',
          inStock: 10,
          threshold: 4,
          unitPrice: 8,
          iconType: 'edit',
          lastRestocked: 'Today',
        },
      ],
      lowStockActions: [],
      invoices: [],
      bills: [],
      employees: [
        {
          id: 'emp-9',
          name: 'Avery Stone',
          role: 'Operations Lead',
          initials: 'AS',
          badgeColor: 'secondary',
          grossPay: 6000,
          taxDeduction: 1200,
          netPay: 4800,
          payDate: 'Nov 15, 2026',
          directDepositAccount: '•••• 9999 (Bank of Test)',
          taxBreakdown: {
            federal: 800,
            state: 200,
            fica: 150,
            medicare: 50,
          },
        },
      ],
      deadlines: [
        {
          id: 'dl-42',
          title: 'Quarterly State Tax',
          subtitle: 'State filing',
          month: 'Nov',
          day: '30',
          status: 'upcoming',
        },
      ],
    };

    window.ipc = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'fingage:businessLoad') return { snapshot };
        if (channel === 'fingage:businessSave') return { success: true };
        if (channel === 'fingage:inventoryLoad') return { items: [] };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as any;
  });

  it('hydrates employee and tax deadline records from the persisted business snapshot', async () => {
    render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', null);
    });

    await waitFor(() => {
      const saveCall = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.find(
        ([channel]) => channel === 'fingage:businessSave',
      );
      expect(saveCall).toBeDefined();
      expect(saveCall?.[1]).toMatchObject({
        employees: [
          expect.objectContaining({ id: 'emp-9', name: 'Avery Stone' }),
        ],
        deadlines: [
          expect.objectContaining({ id: 'dl-42', title: 'Quarterly State Tax' }),
        ],
      });
    });
  });

  it('uses the default profile and migrates legacy inventory when no snapshot exists', async () => {
    window.ipc = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'fingage:businessLoad') return { snapshot: null };
        if (channel === 'fingage:inventoryLoad') {
          return {
            items: [{
              id: 'legacy-inventory-1',
              name: 'Legacy Paper',
              sku: 'PAPER-1',
              category: 'Office Supplies',
              inStock: 8,
              threshold: 2,
              unitPrice: 4,
              iconType: 'print',
              lastRestocked: 'Yesterday',
            }],
          };
        }
        if (channel === 'fingage:businessSave') return { success: true };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as any;

    render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:inventoryLoad', null);
    });

    await waitFor(() => {
      const saveCall = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.find(
        ([channel]) => channel === 'fingage:businessSave',
      );
      expect(saveCall?.[1]).toMatchObject({
        profile: { businessName: 'My Business Ltd.' },
        inventoryItems: [expect.objectContaining({ id: 'legacy-inventory-1' })],
      });
    });
  });
});
