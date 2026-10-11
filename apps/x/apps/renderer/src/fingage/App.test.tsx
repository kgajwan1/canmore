import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import type { InventoryItem, InventoryMovement, LowStockActionItem } from './types';
import type { IPCChannels } from '@x/shared/dist/ipc.js';

describe('FinGage persisted business data', () => {
  let savedSnapshot: Omit<IPCChannels['fingage:businessSave']['req'], 'businessId'>;

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    savedSnapshot = {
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
          barcode: '000000000001',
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

    const invoke = vi.fn(async (channel: string, args?: unknown) => {
        if (channel === 'fingage:businessList') return { activeBusinessId: 'default', businesses: [{ id: 'default', name: 'Northwind Studio' }] };
        if (channel === 'fingage:businessLoad') return { snapshot: savedSnapshot, storage: 'local' as const };
        if (channel === 'fingage:businessExport') return { success: true, canceled: false };
        if (channel === 'fingage:businessActivate') return { success: true };
        if (channel === 'fingage:businessSave') {
          if (typeof args === 'object' && args !== null) Object.assign(savedSnapshot, args);
          return { success: true };
        }
        if (channel === 'fingage:inventoryLoad') return { items: [] };
        if (channel === 'fingage:inventoryMovementCommit') {
          const command = args as {
            barcode: string;
            action: InventoryMovement['action'];
            quantity: number;
            reason: string;
          };
          const lastSave = invoke.mock.calls
            .filter(([name]) => name === 'fingage:businessSave')
            .at(-1)?.[1] as { inventoryItems: InventoryItem[]; lowStockActions: LowStockActionItem[] } | undefined;
          const item = lastSave?.inventoryItems.find((entry) =>
            entry.barcode === command.barcode || entry.sku === command.barcode,
          );
          if (!item) throw new Error('No matching item in test snapshot.');
          const quantityDelta = command.action === 'receive' || command.action === 'adjust'
            ? command.quantity
            : -command.quantity;
          const updatedItem = { ...item, inStock: item.inStock + quantityDelta };
          return {
            item: updatedItem,
            lowStockActions: lastSave?.lowStockActions ?? [],
            movement: {
              id: 'movement-test-1',
              itemId: item.id,
              itemName: item.name,
              sku: item.sku,
              barcode: command.barcode,
              quantityDelta,
              action: command.action,
              reason: command.reason,
              occurredAt: '2026-10-08T12:00:00.000Z',
              ownerId: 'test-user',
              businessId: 'default',
              actorUserId: 'test-user',
            },
          };
        }
        throw new Error(`Unhandled IPC call: ${channel}`);
      });
    window.ipc = {
      invoke,
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;
  });

  it('hydrates employee and tax deadline records from the persisted business snapshot', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    expect(app.getByText(/Demo mode: records are saved locally on this device/)).toBeInTheDocument();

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

  it('exports persisted inventory through the typed main-process API', async () => {
    const app = render(<App />);
    await waitFor(() => expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' }));

    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.click(app.getByRole('button', { name: /Export CSV/ }));

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessExport', {
        businessId: 'default',
        dataset: 'inventory',
        format: 'csv',
      });
    });
  });

  it('switches between isolated businesses through the typed API', async () => {
    let activeBusinessId = 'default';
    const invoke = vi.fn(async (channel: string, args?: unknown) => {
      if (channel === 'fingage:businessList') return {
        activeBusinessId,
        businesses: [{ id: 'default', name: 'Northwind Studio' }, { id: 'business-2', name: 'Sidecar LLC' }],
      };
      if (channel === 'fingage:businessActivate') {
        activeBusinessId = (args as { businessId: string }).businessId;
        return { success: true };
      }
      if (channel === 'fingage:businessLoad') return {
        snapshot: activeBusinessId === 'default' ? savedSnapshot : null,
        storage: 'local' as const,
      };
      if (channel === 'fingage:businessSave') return { success: true };
      throw new Error(`Unhandled IPC call: ${channel}`);
    });
    window.ipc = { invoke, on: vi.fn(() => () => undefined), send: vi.fn() } as unknown as typeof window.ipc;
    const app = render(<App />);
    const selector = await app.findByLabelText('Active business');

    fireEvent.change(selector, { target: { value: 'business-2' } });

    await waitFor(() => expect(selector).toHaveValue('business-2'));
    expect(invoke).toHaveBeenCalledWith('fingage:businessActivate', { businessId: 'business-2' });
  });

  it('shows a persistence warning when saved records cannot be loaded', async () => {
    window.ipc = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'fingage:businessList') return { activeBusinessId: 'default', businesses: [{ id: 'default', name: 'My Business' }] };
        if (channel === 'fingage:businessLoad') throw new Error('disk unavailable');
        if (channel === 'fingage:businessSave') return { success: true };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const app = render(<App />);

    expect(await app.findByRole('alert')).toHaveTextContent('Saved FinGage records could not be loaded');
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:businessSave', expect.anything());
  });

  it('uses the default profile and migrates legacy inventory when no snapshot exists', async () => {
    window.ipc = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'fingage:businessList') return { activeBusinessId: 'default', businesses: [{ id: 'default', name: 'My Business' }] };
        if (channel === 'fingage:businessLoad') return { snapshot: null, storage: 'local' as const };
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
    } as unknown as typeof window.ipc;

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

  it('persists a newly created bill with recalculated payable totals', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Expenses/ })[0]);
    fireEvent.click(app.getByRole('button', { name: 'Add Bill' }));
    fireEvent.change(app.getByLabelText('Vendor / Payee Name'), { target: { value: 'Aperture Labs' } });
    fireEvent.change(app.getByLabelText('Amount ($)'), { target: { value: '125.50' } });
    fireEvent.click(app.getByRole('button', { name: 'Record Bill' }));

    await waitFor(() => {
      const saveCalls = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([channel]) => channel === 'fingage:businessSave',
      );
      expect(saveCalls.at(-1)?.[1]).toMatchObject({
        bills: [expect.objectContaining({ vendor: 'Aperture Labs', amount: 125.5, status: 'pending' })],
        stats: expect.objectContaining({
          pendingBillsTotal: 125.5,
          pendingBillsCount: 1,
          dueSoonBillsCount: 1,
          expectedExpenses: 125.5,
        }),
      });
    });
  });

  it('persists a low-stock SKU with a reorder alert', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.click(app.getByRole('button', { name: 'Add New SKU' }));
    fireEvent.change(app.getByLabelText('Item Title / Name'), { target: { value: 'Low Stock Paper' } });
    fireEvent.change(app.getByLabelText('SKU Number'), { target: { value: 'paper-low' } });
    fireEvent.change(app.getByLabelText('Barcode'), { target: { value: '000000000002' } });
    fireEvent.change(app.getByLabelText('Initial Stock'), { target: { value: '1' } });
    fireEvent.change(app.getByLabelText('Min Threshold'), { target: { value: '3' } });
    fireEvent.change(app.getByLabelText('Unit Cost ($)'), { target: { value: '7.50' } });
    fireEvent.click(app.getByRole('button', { name: 'Catalog SKU' }));

    await waitFor(() => {
      const saveCalls = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([channel]) => channel === 'fingage:businessSave',
      );
      const snapshot = saveCalls.at(-1)?.[1];
      expect(snapshot.inventoryItems).toContainEqual(
        expect.objectContaining({ sku: 'PAPER-LOW', inStock: 1, threshold: 3 }),
      );
      expect(snapshot.lowStockActions).toContainEqual(
        expect.objectContaining({ sku: 'PAPER-LOW', inStock: 1, threshold: 3, severity: 'low' }),
      );
      expect(snapshot.stats).toMatchObject({
        totalInventoryItems: 11,
        totalSkus: 2,
        lowStockAlertsCount: 1,
      });
    });
  });

  it('resolves a barcode and requires review before persisting a stock movement', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });
    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.change(app.getByLabelText('Action'), { target: { value: 'sell' } });
    fireEvent.change(app.getByLabelText('Quantity'), { target: { value: '7' } });
    fireEvent.change(app.getByLabelText('Barcode or SKU'), { target: { value: '000000000001' } });
    fireEvent.click(app.getByRole('button', { name: 'Resolve item' }));

    expect(await app.findAllByText('Notebook')).not.toHaveLength(0);
    expect(app.getByLabelText('Quantity')).toHaveValue(7);
    fireEvent.change(app.getByLabelText('Reason / reference'), { target: { value: 'Retail sale' } });
    fireEvent.click(app.getByRole('button', { name: 'Review movement' }));
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:inventoryMovementCommit', expect.anything());

    fireEvent.click(app.getByRole('button', { name: 'Confirm sell 7 unit(s)' }));

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:inventoryMovementCommit', {
        businessId: 'default',
        barcode: '000000000001',
        action: 'sell',
        quantity: 7,
        reason: 'Retail sale',
      });
    });
    expect(await app.findByText('Retail sale')).toBeInTheDocument();
    expect(app.getByText('-7')).toBeInTheDocument();

    await waitFor(() => {
      expect(savedSnapshot.inventoryItems[0]).toMatchObject({ inStock: 3 });
      expect(savedSnapshot.inventoryMovements).toEqual([
        expect.objectContaining({ action: 'sell', quantityDelta: -7, reason: 'Retail sale' }),
      ]);
    });
    app.unmount();
    const reloadedApp = render(<App />);
    fireEvent.click(reloadedApp.getAllByRole('button', { name: /^Inventory/ })[0]);
    expect(await reloadedApp.findByText('Retail sale')).toBeInTheDocument();
    expect(reloadedApp.getByText('-7')).toBeInTheDocument();
  });

  it('prevents an outbound movement from reducing stock below zero', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });
    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.change(app.getByLabelText('Action'), { target: { value: 'sell' } });
    fireEvent.change(app.getByLabelText('Quantity'), { target: { value: '11' } });
    fireEvent.change(app.getByLabelText('Barcode or SKU'), { target: { value: '000000000001' } });
    fireEvent.click(app.getByRole('button', { name: 'Resolve item' }));

    const quantityInput = app.getByLabelText('Quantity');
    expect(quantityInput).toHaveAttribute('max', '10');
    expect(quantityInput).toHaveAttribute('min', '1');
    expect(await app.findByText('This action would reduce stock below zero.')).toBeInTheDocument();
    expect(app.getByRole('button', { name: 'Review movement' })).toBeDisabled();
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:inventoryMovementCommit', expect.anything());
  });

  it('records a restock order before increasing the displayed inventory on receipt', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.click(app.getByRole('button', { name: 'Add New SKU' }));
    fireEvent.change(app.getByLabelText('Item Title / Name'), { target: { value: 'Restock Paper' } });
    fireEvent.change(app.getByLabelText('SKU Number'), { target: { value: 'restock-paper' } });
    fireEvent.change(app.getByLabelText('Barcode'), { target: { value: '000000000003' } });
    fireEvent.change(app.getByLabelText('Initial Stock'), { target: { value: '1' } });
    fireEvent.change(app.getByLabelText('Min Threshold'), { target: { value: '3' } });
    fireEvent.change(app.getByLabelText('Unit Cost ($)'), { target: { value: '7.50' } });
    fireEvent.click(app.getByRole('button', { name: 'Catalog SKU' }));

    fireEvent.click(app.getByRole('button', { name: 'Generate Restock PO' }));
    fireEvent.click(app.getByRole('button', { name: 'Confirm Purchase PO' }));

    await waitFor(() => {
      const saveCalls = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([channel]) => channel === 'fingage:businessSave',
      );
      const snapshot = saveCalls.at(-1)?.[1];
      expect(snapshot.inventoryItems).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', inStock: 1 }));
      expect(snapshot.restockOrders).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', quantity: 5, status: 'ordered' }));
    });

    fireEvent.click(app.getByRole('button', { name: 'Receive into inventory' }));

    await waitFor(() => {
      const saveCalls = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([channel]) => channel === 'fingage:businessSave',
      );
      const snapshot = saveCalls.at(-1)?.[1];
      expect(snapshot.inventoryItems).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', inStock: 6 }));
      expect(snapshot.restockOrders).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', status: 'received' }));
    });
  });

  it('persists a newly created invoice with recalculated receivables', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Income/ })[0]);
    fireEvent.click(app.getByRole('button', { name: 'Create Invoice' }));
    fireEvent.change(app.getByLabelText('Client Entity'), { target: { value: 'Initech' } });
    fireEvent.change(app.getByLabelText('Amount ($)'), { target: { value: '300' } });
    fireEvent.change(app.getByLabelText('Line Items / Scope'), { target: { value: 'Consulting services' } });
    fireEvent.click(app.getByRole('button', { name: 'Generate Invoice' }));

    await waitFor(() => {
      const saveCalls = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([channel]) => channel === 'fingage:businessSave',
      );
      const snapshot = saveCalls.at(-1)?.[1];
      expect(snapshot.invoices).toContainEqual(
        expect.objectContaining({ client: 'Initech', amount: 300, status: 'not_due' }),
      );
      expect(snapshot.stats).toMatchObject({
        totalRevenue: 0,
        expectedIncome: 300,
        projectedProfit: 300,
      });
    });
  });

  it('shows validation feedback instead of creating an invoice with a blank client', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Income/ })[0]);
    fireEvent.click(app.getByRole('button', { name: 'Create Invoice' }));
    fireEvent.change(app.getByLabelText('Client Entity'), { target: { value: '   ' } });
    fireEvent.change(app.getByLabelText('Amount ($)'), { target: { value: '300' } });
    fireEvent.click(app.getByRole('button', { name: 'Generate Invoice' }));

    expect(await app.findByRole('alert')).toHaveTextContent('Enter a client name and an invoice amount greater than $0.');
  });

  it('normalizes partial persisted snapshots instead of storing undefined ledger records', async () => {
    window.ipc = {
      invoke: vi.fn(async (channel: string) => {
        if (channel === 'fingage:businessList') return { activeBusinessId: 'default', businesses: [{ id: 'default', name: 'Northwind Studio' }] };
        if (channel === 'fingage:businessLoad') {
          return {
            snapshot: {
              profile: {
                businessName: 'Northwind Studio',
                taxId: 'EIN 12-3456789',
                billingEmail: 'finance@northwind.example',
                currency: 'USD ($)',
                autoSync: true,
                emailAlerts: true,
              },
              stats: {
                totalRevenue: 1200,
                revenueGrowthPct: 8,
                pendingBillsTotal: 0,
                pendingBillsCount: 0,
                dueSoonBillsCount: 0,
                expectedIncome: 0,
                expectedExpenses: 0,
                projectedProfit: 0,
                totalInventoryItems: 0,
                totalSkus: 0,
                lowStockAlertsCount: 0,
                totalMonthlyPayroll: 0,
                totalTaxesWithheld: 0,
                ytdTaxContributions: 0,
                annualTaxEstimate: 0,
              },
              inventoryItems: [{
                id: 'inv-legacy',
                name: 'Legacy Notebook',
                sku: 'LEGACY-1',
                category: 'Office Supplies',
                inStock: 5,
                threshold: 2,
                unitPrice: 6,
                iconType: 'edit',
                lastRestocked: 'Yesterday',
              }],
            },
          };
        }
        if (channel === 'fingage:businessSave') return { success: true };
        if (channel === 'fingage:inventoryLoad') return { items: [] };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;

    render(<App />);

    await waitFor(() => {
      const saveCall = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.find(
        ([channel]) => channel === 'fingage:businessSave',
      );
      expect(saveCall?.[1]).toMatchObject({
        profile: expect.objectContaining({ businessName: 'Northwind Studio' }),
        invoices: expect.any(Array),
        bills: expect.any(Array),
        lowStockActions: expect.any(Array),
        employees: expect.any(Array),
        deadlines: expect.any(Array),
      });
      expect(saveCall?.[1].invoices).not.toBe(undefined);
      expect(saveCall?.[1].bills).not.toBe(undefined);
    });
  });
});
