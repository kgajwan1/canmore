import { cleanup, fireEvent, render as testingRender, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/contexts/theme-context';
import App from './App';
import { RestockModal } from './components/modals/RestockModal';
import type { InventoryMovement, LowStockActionItem } from './types';
import type { IPCChannels } from '@x/shared/dist/ipc.js';

type TestSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type TestMutation = IPCChannels['fingage:businessMutate']['req']['mutations'][number];

function render(ui: ReactNode) {
  return testingRender(<ThemeProvider defaultTheme="light">{ui}</ThemeProvider>);
}

function applyMutations(snapshot: TestSnapshot, mutations: TestMutation[]): void {
  const data = snapshot as unknown as Record<string, unknown>;
  for (const mutation of mutations) {
    if (mutation.entity === 'profile' || mutation.entity === 'stats') {
      data[mutation.entity] = mutation.record;
      continue;
    }
    const records = (data[mutation.entity] ??= []) as Array<{ id: string }>;
    if (mutation.action === 'create') records.unshift(mutation.record);
    else if (mutation.action === 'update') {
      const index = records.findIndex((record) => record.id === mutation.record.id);
      if (index >= 0) records[index] = mutation.record;
    } else {
      data[mutation.entity] = records.filter((record) => record.id !== mutation.id);
    }
  }
}

describe('FinGage persisted business data', () => {
  let savedSnapshot: TestSnapshot;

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
        if (channel === 'fingage:availabilityLoad') return { location: null, commitments: [] };
        if (channel === 'fingage:businessExport') return { success: true, canceled: false };
        if (channel === 'fingage:businessActivate') return { success: true };
        if (channel === 'fingage:businessMutate') {
          applyMutations(savedSnapshot, (args as { mutations: TestMutation[] }).mutations);
          return { success: true };
        }
        if (channel === 'fingage:inventoryLoad') return { items: [] };
        if (channel === 'fingage:inventoryMovementCommit') {
          const command = args as {
            barcode: string;
            action: InventoryMovement['action'];
            quantity: number;
            reason: string;
            restockOrderId?: string;
          };
          const item = savedSnapshot.inventoryItems.find((entry) =>
            entry.barcode === command.barcode || entry.sku === command.barcode,
          );
          if (!item) throw new Error('No matching item in test snapshot.');
          const quantityDelta = command.action === 'receive' || command.action === 'adjust'
            ? command.quantity
            : -command.quantity;
          const updatedItem = { ...item, inStock: item.inStock + quantityDelta };
          const movement = {
            id: `movement-test-${(savedSnapshot.inventoryMovements ?? []).length + 1}`,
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
          };
          savedSnapshot.inventoryItems = savedSnapshot.inventoryItems.map((entry) => entry.id === item.id ? updatedItem : entry);
          savedSnapshot.inventoryMovements = [movement, ...(savedSnapshot.inventoryMovements ?? [])];
          if (command.restockOrderId) {
            savedSnapshot.restockOrders = (savedSnapshot.restockOrders ?? []).map((order) => order.id === command.restockOrderId
              ? { ...order, status: 'received', receivedAt: movement.occurredAt }
              : order);
          }
          return {
            item: updatedItem,
            lowStockActions: savedSnapshot.lowStockActions,
            movement,
            ...(command.restockOrderId
              ? { restockOrder: savedSnapshot.restockOrders?.find((order) => order.id === command.restockOrderId) }
              : {}),
          };
        }
        if (channel === 'gmail:getConnectionStatus') return { connected: true, hasRequiredScope: true, missingScopes: [], email: 'account@northwind.example' };
        if (channel === 'gmail:saveDraft') {
          const payload = args as { subject: string; bodyText: string; to?: string };
          return { draftId: `draft-${payload.subject.toLowerCase().replace(/\s+/g, '-')}`, error: undefined };
        }
        throw new Error(`Unhandled IPC call: ${channel}`);
      });
    window.ipc = {
      invoke,
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;
  });

  it('creates a reviewable supplier draft before the user sends it', async () => {
    const item: LowStockActionItem = {
      id: 'alert-1',
      name: 'Notebook',
      sku: 'NOTE-1',
      inStock: 3,
      threshold: 5,
      severity: 'low',
      category: 'Office Supplies',
      unitCost: 8,
      supplier: 'orders@northwind.example',
      suggestedReorder: 20,
    };

    render(
      <RestockModal
        item={item}
        isOpen
        onClose={() => undefined}
        onConfirmRestock={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /create supplier email draft/i }));

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('gmail:getConnectionStatus', {});
    });

    await waitFor(() => {
      const call = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.find(([channel]) => channel === 'gmail:saveDraft');
      expect(call).toBeDefined();
      expect(call?.[1]).toEqual(expect.objectContaining({
        subject: expect.stringContaining('Notebook'),
        bodyText: expect.stringContaining('Requested quantity: 20 units'),
      }));
    });
  });

  it('hydrates employee and tax deadline records from the persisted business snapshot', async () => {
    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });

    expect(app.queryByText(/Demo mode: records are saved locally on this device/)).not.toBeInTheDocument();

    expect(savedSnapshot.employees).toContainEqual(expect.objectContaining({ id: 'emp-9', name: 'Avery Stone' }));
    expect(savedSnapshot.deadlines).toContainEqual(expect.objectContaining({ id: 'dl-42', title: 'Quarterly State Tax' }));
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:businessMutate', expect.anything());
  });

  it('removes stale low-stock alerts for items that are not in the inventory catalog', async () => {
    savedSnapshot.lowStockActions = [{
      id: 'orphan-alert',
      name: 'Removed Product',
      sku: 'REMOVED-1',
      inStock: 0,
      threshold: 5,
      severity: 'critical',
      category: 'Office Supplies',
      unitCost: 8,
      supplier: 'Acme',
      suggestedReorder: 10,
    }];
    const app = render(<App />);

    await waitFor(() => expect(savedSnapshot.lowStockActions).toEqual([]));
    const reconciliationCall = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls
      .find(([channel]) => channel === 'fingage:businessMutate');
    expect((reconciliationCall?.[1] as { mutations: TestMutation[] }).mutations).toContainEqual({
      entity: 'lowStockActions',
      action: 'delete',
      id: 'orphan-alert',
    });

    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    expect(app.getByText('No low-stock items need attention. New alerts appear when stock reaches its threshold.'))
      .toBeInTheDocument();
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
      if (channel === 'fingage:businessMutate') return { success: true };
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
        if (channel === 'fingage:businessMutate') return { success: true };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const app = render(<App />);

    expect(await app.findByRole('alert')).toHaveTextContent('Saved FinGage records could not be loaded');
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:businessMutate', expect.anything());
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
        if (channel === 'fingage:businessMutate') return { success: true };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;

    render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:inventoryLoad', { businessId: 'default' });
    });

    await waitFor(() => {
      const mutationCall = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls.find(
        ([channel]) => channel === 'fingage:businessMutate',
      );
      const mutations = (mutationCall?.[1] as { mutations: TestMutation[] }).mutations;
      expect(mutations).toContainEqual(expect.objectContaining({
        entity: 'profile', action: 'create', record: expect.objectContaining({ businessName: 'My Business Ltd.' }),
      }));
      expect(mutations).toContainEqual(expect.objectContaining({
        entity: 'inventoryItems', action: 'create', record: expect.objectContaining({ id: 'legacy-inventory-1' }),
      }));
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
      expect(savedSnapshot.bills).toContainEqual(
        expect.objectContaining({ vendor: 'Aperture Labs', amount: 125.5, status: 'pending' }),
      );
      expect(savedSnapshot.stats).toMatchObject({
        pendingBillsTotal: 125.5,
        pendingBillsCount: 1,
        dueSoonBillsCount: 1,
        expectedExpenses: 125.5,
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
      expect(savedSnapshot.inventoryItems).toContainEqual(
        expect.objectContaining({ sku: 'PAPER-LOW', inStock: 1, threshold: 3 }),
      );
      expect(savedSnapshot.lowStockActions).toContainEqual(
        expect.objectContaining({ sku: 'PAPER-LOW', inStock: 1, threshold: 3, severity: 'low' }),
      );
      expect(savedSnapshot.stats).toMatchObject({
        totalInventoryItems: 11,
        totalSkus: 2,
        lowStockAlertsCount: 1,
      });
      const call = (window.ipc.invoke as ReturnType<typeof vi.fn>).mock.calls
        .filter(([channel]) => channel === 'fingage:businessMutate')
        .at(-1);
      expect((call?.[1] as { mutations: TestMutation[] }).mutations).toHaveLength(3);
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
    expect(await app.findByText(/Review: sell 7 unit\(s\) of Notebook; on hand will become 3\./)).toBeInTheDocument();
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

  it.each([
    ['Add units', 'receive', 3, 13, 3],
    ['Remove units', 'remove', 4, 6, -4],
    ['Edit quantity', 'adjust', 8, 8, -2],
    ['Edit quantity', 'adjust', 12, 12, 2],
    ['Edit quantity', 'adjust', 0, 0, -10],
  ])('persists %s from the item dropdown with an audit movement', async (label, action, quantity, nextStock, quantityDelta) => {
    const app = render(<App />);
    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });
    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    fireEvent.keyDown(await app.findByRole('button', { name: 'Actions for Notebook' }), { key: 'ArrowDown' });
    fireEvent.click(await app.findByRole('menuitem', { name: label }));
    const settingStockCount = label === 'Edit quantity';
    fireEvent.change(app.getByLabelText(settingStockCount ? 'New stock count' : 'Quantity'), { target: { value: String(quantity) } });
    fireEvent.change(app.getByLabelText('Reason / reference'), { target: { value: 'Ledger item adjustment' } });
    fireEvent.click(app.getByRole('button', { name: 'Review movement' }));
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:inventoryMovementCommit', expect.anything());
    fireEvent.click(app.getByRole('button', {
      name: settingStockCount ? `Confirm stock count ${quantity}` : `Confirm ${action} ${Math.abs(quantity)} unit(s)`,
    }));

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:inventoryMovementCommit', {
        businessId: 'default',
        barcode: '000000000001',
        action,
        quantity: settingStockCount ? quantityDelta : quantity,
        reason: 'Ledger item adjustment',
        ...(settingStockCount ? { expectedOnHand: 10 } : {}),
      });
      expect(savedSnapshot.inventoryItems[0].inStock).toBe(nextStock);
      expect(savedSnapshot.inventoryMovements).toContainEqual(expect.objectContaining({
        itemId: 'inventory-1', action, quantityDelta, reason: 'Ledger item adjustment',
      }));
    });
    expect(await app.findByText('Ledger item adjustment')).toBeInTheDocument();
    app.unmount();
    const reloadedApp = render(<App />);
    fireEvent.click(reloadedApp.getAllByRole('button', { name: /^Inventory/ })[0]);
    expect(await reloadedApp.findByText('Ledger item adjustment')).toBeInTheDocument();
    expect(reloadedApp.getByRole('button', { name: 'Actions for Notebook' }).closest('tr')).toHaveTextContent(String(nextStock));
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
    expect(app.getByRole('button', { name: 'Confirm sell 11 unit(s)' })).toBeDisabled();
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

    fireEvent.click(await app.findByRole('button', { name: 'Review reorder request' }));
    expect(app.getByRole('note')).toHaveTextContent('Place the order with the supplier separately');
    fireEvent.click(app.getByRole('button', { name: 'Save restock request' }));

    await waitFor(() => {
      expect(savedSnapshot.inventoryItems).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', inStock: 1 }));
      expect(savedSnapshot.restockOrders).toContainEqual(expect.objectContaining({
        sku: 'RESTOCK-PAPER', quantity: 5, status: 'ordered',
        inventoryItem: expect.objectContaining({ sku: 'RESTOCK-PAPER', barcode: '000000000003', inStock: 1 }),
      }));
    });

    fireEvent.click(app.getByRole('button', { name: 'Record supplier delivery' }));
    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:inventoryMovementCommit', expect.objectContaining({
        action: 'receive',
        restockOrderId: expect.any(String),
      }));
    });

    await waitFor(() => {
      expect(savedSnapshot.inventoryItems).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', inStock: 6 }));
      expect(savedSnapshot.restockOrders).toContainEqual(expect.objectContaining({ sku: 'RESTOCK-PAPER', status: 'received' }));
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
      expect(savedSnapshot.invoices).toContainEqual(
        expect.objectContaining({ client: 'Initech', amount: 300, status: 'not_due' }),
      );
      expect(savedSnapshot.stats).toMatchObject({ expectedIncome: 300, projectedProfit: 300 });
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
        if (channel === 'fingage:businessMutate') return { success: true };
        if (channel === 'fingage:inventoryLoad') return { items: [] };
        throw new Error(`Unhandled IPC call: ${channel}`);
      }),
      on: vi.fn(() => () => undefined),
      send: vi.fn(),
    } as unknown as typeof window.ipc;

    const app = render(<App />);

    await waitFor(() => {
      expect(window.ipc.invoke).toHaveBeenCalledWith('fingage:businessLoad', { businessId: 'default' });
    });
    fireEvent.click(app.getAllByRole('button', { name: /^Inventory/ })[0]);
    expect(await app.findByText('Legacy Notebook')).toBeInTheDocument();
    expect(window.ipc.invoke).not.toHaveBeenCalledWith('fingage:businessMutate', expect.anything());
  });
});
