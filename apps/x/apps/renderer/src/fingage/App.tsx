import { useEffect, useMemo, useState } from 'react';
import { fingageInventory } from '@x/shared';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { 
  INITIAL_STATS, 
  INITIAL_INVOICES, 
  INITIAL_BILLS, 
  INITIAL_MOST_USED_ITEMS, 
  INITIAL_LOW_STOCK_ALERTS, 
  INITIAL_EMPLOYEES, 
  INITIAL_TAX_DEADLINES,
  INITIAL_BUSINESS_PROFILE
} from './data/initialData';
import type { 
  TabType, 
  BusinessProfile,
  BusinessStats, 
  InvoiceItem, 
  BillItem, 
  InventoryItem, 
  InventoryMovement,
  LowStockActionItem, 
  RestockOrder,
  EmployeePayroll, 
  TaxDeadline 
} from './types';
import { TopNavBar } from './components/TopNavBar';
import { SideNavBar } from './components/SideNavBar';
import { OverviewScreen } from './components/screens/OverviewScreen';
import { InventoryScreen } from './components/screens/InventoryScreen';
import { PayrollScreen } from './components/screens/PayrollScreen';
import { IncomeScreen } from './components/screens/IncomeScreen';
import { ExpensesScreen } from './components/screens/ExpensesScreen';
import { ReportsScreen } from './components/screens/ReportsScreen';
import { ProfileSettingsScreen } from './components/screens/ProfileSettingsScreen';

// Modals
import { NewItemModal } from './components/modals/NewItemModal';
import { RestockModal } from './components/modals/RestockModal';
import { RunPayrollModal } from './components/modals/RunPayrollModal';
import { PayStubModal } from './components/modals/PayStubModal';
import { SendReminderModal } from './components/modals/SendReminderModal';
import { InvoicesModal } from './components/modals/InvoicesModal';
import { BillsModal } from './components/modals/BillsModal';
import { UpgradePlanModal } from './components/modals/UpgradePlanModal';
import { ToastContainer } from './components/Toast';
import type { ToastMessage } from './components/Toast';
import { RowboatHostPanel } from './components/RowboatHostPanel';
import { deriveOperatingStats } from './operatingStats';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type BusinessMutation = IPCChannels['fingage:businessMutate']['req']['mutations'][number];

function snapshotCreateMutations(snapshot: BusinessSnapshot): BusinessMutation[] {
  const mutations: BusinessMutation[] = [];
  if (snapshot.profile) mutations.push({ entity: 'profile', action: 'create', record: snapshot.profile });
  mutations.push({ entity: 'stats', action: 'create', record: snapshot.stats });
  for (const [entity, records] of [
    ['inventoryItems', snapshot.inventoryItems],
    ['lowStockActions', snapshot.lowStockActions],
    ['restockOrders', snapshot.restockOrders ?? []],
    ['invoices', snapshot.invoices],
    ['bills', snapshot.bills],
    ['employees', snapshot.employees],
    ['deadlines', snapshot.deadlines],
  ] as const) {
    for (const record of [...records].reverse()) {
      mutations.push({ entity, action: 'create', record } as BusinessMutation);
    }
  }
  return mutations;
}

function lowStockReconciliationMutations(
  existing: LowStockActionItem[],
  reconciled: LowStockActionItem[],
): BusinessMutation[] {
  const existingById = new Map(existing.map((alert) => [alert.id, alert]));
  const reconciledById = new Map(reconciled.map((alert) => [alert.id, alert]));
  const mutations: BusinessMutation[] = [];

  for (const alert of existing) {
    if (!reconciledById.has(alert.id)) mutations.push({ entity: 'lowStockActions', action: 'delete', id: alert.id });
  }
  for (const alert of reconciled) {
    const previous = existingById.get(alert.id);
    if (!previous) mutations.push({ entity: 'lowStockActions', action: 'create', record: alert });
    else if (JSON.stringify(previous) !== JSON.stringify(alert)) {
      mutations.push({ entity: 'lowStockActions', action: 'update', record: alert });
    }
  }
  return mutations;
}

function createInitialBusinessSnapshot(): BusinessSnapshot {
  return {
    profile: { ...INITIAL_BUSINESS_PROFILE },
    stats: INITIAL_STATS,
    invoices: INITIAL_INVOICES,
    bills: INITIAL_BILLS,
    inventoryItems: INITIAL_MOST_USED_ITEMS,
    inventoryMovements: [],
    lowStockActions: INITIAL_LOW_STOCK_ALERTS,
    restockOrders: [],
    employees: INITIAL_EMPLOYEES,
    deadlines: INITIAL_TAX_DEADLINES,
  };
}

function createEmptyBusinessSnapshot(businessName: string): BusinessSnapshot {
  return {
    profile: { ...INITIAL_BUSINESS_PROFILE, businessName },
    stats: {
      totalRevenue: 0,
      revenueGrowthPct: 0,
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
    invoices: [],
    bills: [],
    inventoryItems: [],
    inventoryMovements: [],
    lowStockActions: [],
    restockOrders: [],
    employees: [],
    deadlines: [],
  };
}

function withOperatingStats(snapshot: BusinessSnapshot): BusinessSnapshot {
  const lowStockActions = fingageInventory.reconcileLowStockActions(
    snapshot.inventoryItems,
    snapshot.lowStockActions,
  );
  return {
    ...snapshot,
    lowStockActions,
    stats: deriveOperatingStats(snapshot.stats, {
      bills: snapshot.bills,
      inventoryItems: snapshot.inventoryItems,
      invoices: snapshot.invoices,
      lowStockActions,
    }),
  };
}

function normalizeBusinessSnapshot(snapshot: Partial<{
  profile: BusinessProfile;
  stats: BusinessStats;
  invoices: InvoiceItem[];
  bills: BillItem[];
  inventoryItems: InventoryItem[];
  inventoryMovements: InventoryMovement[];
  lowStockActions: LowStockActionItem[];
  restockOrders: RestockOrder[];
  employees: EmployeePayroll[];
  deadlines: TaxDeadline[];
}> | null | undefined) {
  const safeSnapshot = snapshot ?? {};
  const inventoryItems = (Array.isArray(safeSnapshot.inventoryItems) ? safeSnapshot.inventoryItems : INITIAL_MOST_USED_ITEMS)
    .map((item) => ({ ...item, barcode: item.barcode?.trim() || item.sku }));
  const lowStockActions = fingageInventory.reconcileLowStockActions(
    inventoryItems,
    Array.isArray(safeSnapshot.lowStockActions) ? safeSnapshot.lowStockActions : INITIAL_LOW_STOCK_ALERTS,
  );

  return {
    profile: safeSnapshot.profile ?? INITIAL_BUSINESS_PROFILE,
    stats: safeSnapshot.stats ?? INITIAL_STATS,
    invoices: Array.isArray(safeSnapshot.invoices) ? safeSnapshot.invoices : INITIAL_INVOICES,
    bills: Array.isArray(safeSnapshot.bills) ? safeSnapshot.bills : INITIAL_BILLS,
    inventoryItems,
    inventoryMovements: Array.isArray(safeSnapshot.inventoryMovements) ? safeSnapshot.inventoryMovements : [],
    lowStockActions,
    restockOrders: Array.isArray(safeSnapshot.restockOrders) ? safeSnapshot.restockOrders : [],
    employees: Array.isArray(safeSnapshot.employees) ? safeSnapshot.employees : INITIAL_EMPLOYEES,
    deadlines: Array.isArray(safeSnapshot.deadlines) ? safeSnapshot.deadlines : INITIAL_TAX_DEADLINES,
  };
}

export default function App() {
  // Navigation State
  const [activeTab, setActiveTab] = useState<TabType>('overview');

  // Application Data States
  const [stats, setStats] = useState<BusinessStats>(INITIAL_STATS);
  const [invoices, setInvoices] = useState<InvoiceItem[]>(INITIAL_INVOICES);
  const [bills, setBills] = useState<BillItem[]>(INITIAL_BILLS);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>(INITIAL_MOST_USED_ITEMS);
  const [inventoryMovements, setInventoryMovements] = useState<InventoryMovement[]>([]);
  const [lowStockActions, setLowStockActions] = useState<LowStockActionItem[]>(INITIAL_LOW_STOCK_ALERTS);
  const [restockOrders, setRestockOrders] = useState<RestockOrder[]>([]);
  const [employees, setEmployees] = useState<EmployeePayroll[]>(INITIAL_EMPLOYEES);
  const [deadlines, setDeadlines] = useState<TaxDeadline[]>(INITIAL_TAX_DEADLINES);
  const [businessProfile, setBusinessProfile] = useState<BusinessProfile>(INITIAL_BUSINESS_PROFILE);
  const [businesses, setBusinesses] = useState<Array<{ id: string; name: string }>>([]);
  const [activeBusinessId, setActiveBusinessId] = useState('default');
  const [inventoryAvailability, setInventoryAvailability] = useState<IPCChannels['fingage:availabilityLoad']['res']>({
    location: null,
    commitments: [],
  });
  const [availabilityIssue, setAvailabilityIssue] = useState<string | null>(null);
  const [businessLoaded, setBusinessLoaded] = useState(false);
  const [persistenceStorage, setPersistenceStorage] = useState<'local' | 'postgres'>('local');
  const [persistenceIssue, setPersistenceIssue] = useState<string | null>(null);
  const operatingStats = useMemo(
    () => deriveOperatingStats(stats, { bills, inventoryItems, invoices, lowStockActions }),
    [bills, inventoryItems, invoices, lowStockActions, stats],
  );

  const applyBusinessSnapshot = (snapshot: Parameters<typeof normalizeBusinessSnapshot>[0]) => {
    const normalized = normalizeBusinessSnapshot(snapshot);
    setBusinessProfile(normalized.profile);
    setStats(normalized.stats);
    setInvoices(normalized.invoices);
    setBills(normalized.bills);
    setInventoryItems(normalized.inventoryItems);
    setInventoryMovements(normalized.inventoryMovements);
    setLowStockActions(normalized.lowStockActions);
    setRestockOrders(normalized.restockOrders);
    setEmployees(normalized.employees);
    setDeadlines(normalized.deadlines);
  };

  const statsMutationFor = (ledger: Partial<{
    bills: BillItem[];
    inventoryItems: InventoryItem[];
    invoices: InvoiceItem[];
    lowStockActions: LowStockActionItem[];
  }> = {}): BusinessMutation => ({
    entity: 'stats',
    action: 'update',
    record: deriveOperatingStats(stats, {
      bills: ledger.bills ?? bills,
      inventoryItems: ledger.inventoryItems ?? inventoryItems,
      invoices: ledger.invoices ?? invoices,
      lowStockActions: ledger.lowStockActions ?? lowStockActions,
    }),
  });

  const persistBusinessMutations = async (businessId: string, mutations: BusinessMutation[]): Promise<boolean> => {
    try {
      await window.ipc.invoke('fingage:businessMutate', { businessId, mutations });
      setPersistenceIssue(null);
      return true;
    } catch (error) {
      console.error('[fingage] failed to persist business record mutation:', error);
      setPersistenceIssue(error instanceof Error ? error.message : 'FinGage could not save your latest changes.');
      return false;
    }
  };

  const loadInventoryAvailability = async (businessId: string) => {
    try {
      const availability = await window.ipc.invoke('fingage:availabilityLoad', { businessId });
      setInventoryAvailability(availability);
      setAvailabilityIssue(null);
    } catch (error) {
      console.error('[fingage] failed to load inventory availability settings:', error);
      setInventoryAvailability({ location: null, commitments: [] });
      setAvailabilityIssue(error instanceof Error ? error.message : 'Inventory availability settings could not be loaded.');
    }
  };

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const registry = await window.ipc.invoke('fingage:businessList', null);
      if (cancelled) return;
      setBusinesses(registry.businesses);
      setActiveBusinessId(registry.activeBusinessId);
      const { snapshot, storage } = await window.ipc.invoke('fingage:businessLoad', { businessId: registry.activeBusinessId });
      if (cancelled) return;
      setPersistenceStorage(storage);
      if (snapshot) {
        const normalized = normalizeBusinessSnapshot(snapshot);
        applyBusinessSnapshot(normalized);
        const reconciliations = lowStockReconciliationMutations(
          Array.isArray(snapshot.lowStockActions) ? snapshot.lowStockActions : [],
          normalized.lowStockActions,
        );
        if (reconciliations.length > 0) {
          await persistBusinessMutations(registry.activeBusinessId, reconciliations);
        }
      } else {
        let initialSnapshot = createEmptyBusinessSnapshot(
          registry.businesses.find((business) => business.id === registry.activeBusinessId)?.name ?? 'New Business',
        );
        if (registry.activeBusinessId === 'default') {
          const { items } = await window.ipc.invoke('fingage:inventoryLoad', { businessId: registry.activeBusinessId });
          initialSnapshot = {
            ...createInitialBusinessSnapshot(),
            inventoryItems: items.length > 0 ? items : INITIAL_MOST_USED_ITEMS,
          };
        }
        initialSnapshot = withOperatingStats(initialSnapshot);
        applyBusinessSnapshot(initialSnapshot);
        if (!await persistBusinessMutations(registry.activeBusinessId, snapshotCreateMutations(initialSnapshot))) {
          throw new Error('Initial FinGage records could not be saved.');
        }
      }
      await loadInventoryAvailability(registry.activeBusinessId);
      if (!cancelled) setBusinessLoaded(true);
    })().catch((error) => {
      console.error('[fingage] failed to load business data:', error);
      setPersistenceIssue('Saved FinGage records could not be loaded. Changes made in this session may not be retained.');
      setBusinessLoaded(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Modals States
  const [newItemModalOpen, setNewItemModalOpen] = useState(false);
  const [restockModalItem, setRestockModalItem] = useState<LowStockActionItem | null>(null);
  const [runPayrollModalOpen, setRunPayrollModalOpen] = useState(false);
  const [payStubModalEmployee, setPayStubModalEmployee] = useState<EmployeePayroll | null>(null);
  const [sendReminderModalInvoice, setSendReminderModalInvoice] = useState<InvoiceItem | null>(null);
  const [invoicesModalOpen, setInvoicesModalOpen] = useState(false);
  const [billsModalOpen, setBillsModalOpen] = useState(false);
  const [upgradePlanModalOpen, setUpgradePlanModalOpen] = useState(false);

  // Toast notifications
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = (type: 'success' | 'error' | 'info', message: string) => {
    const id = Date.now().toString() + Math.random().toString(36).substr(2, 4);
    setToasts((prev) => [...prev, { id, type, message }]);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const handleBusinessChange = async (businessId: string) => {
    if (businessId === activeBusinessId) return;
    setBusinessLoaded(false);
    setPersistenceIssue(null);
    try {
      await window.ipc.invoke('fingage:businessActivate', { businessId });
      const { snapshot, storage } = await window.ipc.invoke('fingage:businessLoad', { businessId });
      const business = businesses.find((entry) => entry.id === businessId);
      setActiveBusinessId(businessId);
      setPersistenceStorage(storage);
      if (snapshot) {
        const normalized = normalizeBusinessSnapshot(snapshot);
        applyBusinessSnapshot(normalized);
        const reconciliations = lowStockReconciliationMutations(
          Array.isArray(snapshot.lowStockActions) ? snapshot.lowStockActions : [],
          normalized.lowStockActions,
        );
        if (reconciliations.length > 0) await persistBusinessMutations(businessId, reconciliations);
      } else {
        let initialSnapshot = createEmptyBusinessSnapshot(business?.name ?? 'New Business');
        if (businessId === 'default') {
          const { items } = await window.ipc.invoke('fingage:inventoryLoad', { businessId });
          initialSnapshot = {
            ...createInitialBusinessSnapshot(),
            inventoryItems: items.length > 0 ? items : INITIAL_MOST_USED_ITEMS,
          };
        }
        initialSnapshot = withOperatingStats(initialSnapshot);
        applyBusinessSnapshot(initialSnapshot);
        if (!await persistBusinessMutations(businessId, snapshotCreateMutations(initialSnapshot))) {
          throw new Error('Initial FinGage records could not be saved.');
        }
      }
      await loadInventoryAvailability(businessId);
      setBusinessLoaded(true);
    } catch (error) {
      console.error('[fingage] failed to switch business:', error);
      setPersistenceIssue(error instanceof Error ? error.message : 'The selected business could not be loaded.');
      setBusinessLoaded(false);
    }
  };

  const handleConfigureAvailability = async (name: string) => {
    try {
      const { location } = await window.ipc.invoke('fingage:availabilityConfigure', {
        businessId: activeBusinessId,
        name,
      });
      setInventoryAvailability((current) => ({ ...current, location }));
      setAvailabilityIssue(null);
      addToast('success', `Inventory availability is configured for ${location.name}.`);
    } catch (error) {
      console.error('[fingage] failed to configure inventory availability location:', error);
      throw error;
    }
  };

  const handleAvailabilityCommitmentMutation = async (
    mutation: IPCChannels['fingage:availabilityCommitmentMutate']['req']['mutation'],
  ) => {
    try {
      await window.ipc.invoke('fingage:availabilityCommitmentMutate', {
        businessId: activeBusinessId,
        mutation,
      });
      const updated = await window.ipc.invoke('fingage:availabilityLoad', { businessId: activeBusinessId });
      setInventoryAvailability(updated);
      setAvailabilityIssue(null);
      addToast('success', 'Inventory commitment updated.');
    } catch (error) {
      console.error('[fingage] failed to update inventory commitment:', error);
      throw error;
    }
  };

  const handleCreateBusiness = async (name: string) => {
    try {
      const business = await window.ipc.invoke('fingage:businessCreate', { name });
      setBusinesses((current) => [...current.filter((entry) => entry.id !== business.id), business]);
      await handleBusinessChange(business.id);
      addToast('success', `Created ${business.name}.`);
    } catch (error) {
      console.error('[fingage] failed to create business:', error);
      addToast('error', error instanceof Error ? error.message : 'The business could not be created.');
    }
  };

  // Inventory Handlers
  const handleAddNewItem = async (itemData: Omit<InventoryItem, 'id'>) => {
    const normalizedSku = itemData.sku.trim().toUpperCase();
    const normalizedBarcode = itemData.barcode?.trim().toUpperCase();
    const identifiers = [normalizedSku, normalizedBarcode].filter((value): value is string => Boolean(value));
    if (!normalizedBarcode || normalizedSku === normalizedBarcode || inventoryItems.some((item) =>
      identifiers.some((identifier) =>
        item.sku.toUpperCase() === identifier || item.barcode?.toUpperCase() === identifier,
      ),
    )) {
      addToast('error', 'A unique barcode is required for every inventory item.');
      return;
    }
    const newItem: InventoryItem = {
      ...itemData,
      id: `item-${crypto.randomUUID()}`,
    };
    const nextItems = [newItem, ...inventoryItems];
    const nextAlerts = fingageInventory.reconcileLowStockActions(nextItems, lowStockActions);
    const mutations: BusinessMutation[] = [
      { entity: 'inventoryItems', action: 'create', record: newItem },
      ...lowStockReconciliationMutations(lowStockActions, nextAlerts),
      statsMutationFor({ inventoryItems: nextItems, lowStockActions: nextAlerts }),
    ];
    if (!await persistBusinessMutations(activeBusinessId, mutations)) {
      addToast('error', 'The inventory item could not be saved.');
      return;
    }
    setInventoryItems(nextItems);
    setLowStockActions(nextAlerts);
    addToast('success', `Created inventory SKU "${newItem.name}" (#${newItem.sku})`);
  };

  const handleCommitInventoryMovement = async (
    command: Omit<IPCChannels['fingage:inventoryMovementCommit']['req'], 'businessId'>,
  ): Promise<boolean> => {
    try {
      const result = await window.ipc.invoke('fingage:inventoryMovementCommit', {
        ...command,
        businessId: activeBusinessId,
      });
      setInventoryItems((previous) => previous.some((item) => item.id === result.item.id)
        ? previous.map((item) => item.id === result.item.id ? result.item : item)
        : [...previous, result.item]);
      setLowStockActions(result.lowStockActions);
      const updatedRestockOrder = result.restockOrder;
      if (updatedRestockOrder) {
        setRestockOrders((previous) => previous.map((order) => order.id === updatedRestockOrder.id ? updatedRestockOrder : order));
      }
      setInventoryMovements((previous) => [result.movement, ...previous]);
      addToast('success', `${result.item.name} ${command.action === 'sell' ? 'sold' : command.action === 'remove' ? 'removed' : command.action === 'adjust' ? 'adjusted' : command.action === 'transfer' ? 'transferred' : 'received'}: ${Math.abs(result.movement.quantityDelta)} unit(s).`);
      return true;
    } catch (error) {
      console.error('[fingage] failed to record inventory movement:', error);
      addToast('error', error instanceof Error ? error.message : 'The inventory movement could not be saved.');
      return false;
    }
  };

  const handleRestockClick = (actionItem: LowStockActionItem) => {
    setRestockModalItem(actionItem);
  };

  const handleConfirmRestock = async (
    actionItem: LowStockActionItem,
    quantity: number,
    shippingMethod: RestockOrder['shippingMethod'],
  ) => {
    const order: RestockOrder = {
      id: `restock-${crypto.randomUUID()}`,
      sku: actionItem.sku,
      itemName: actionItem.name,
      supplier: actionItem.supplier,
      quantity,
      unitCost: actionItem.unitCost,
      shippingMethod,
      status: 'ordered',
      orderedAt: new Date().toISOString(),
      inventoryItem: inventoryItems.find((item) => item.sku === actionItem.sku),
    };
    if (!await persistBusinessMutations(activeBusinessId, [{ entity: 'restockOrders', action: 'create', record: order }])) {
      addToast('error', 'The restock order could not be saved.');
      return;
    }
    setRestockOrders((prev) => [order, ...prev]);
    addToast('success', `Restock request saved for ${quantity} units of ${actionItem.name}. Place the order with the supplier separately.`);
  };

  const handleReceiveRestockOrder = async (orderId: string) => {
    const order = restockOrders.find((candidate) => candidate.id === orderId);
    if (!order || order.status !== 'ordered') return;

    const movementSaved = await handleCommitInventoryMovement({
      barcode: order.sku,
      action: 'receive',
      quantity: order.quantity,
      reason: `Received restock order ${order.id}`,
      restockOrderId: order.id,
    });
    if (!movementSaved) return;
  };

  // Invoices & Reminders Handlers
  const handleSendReminderClick = (invoice: InvoiceItem) => {
    setSendReminderModalInvoice(invoice);
  };

  const handleConfirmSendReminder = async (invoice: InvoiceItem) => {
    const updatedInvoice = { ...invoice, status: 'reminded' as const };
    const nextInvoices = invoices.map((inv) => inv.id === invoice.id ? updatedInvoice : inv);
    if (!await persistBusinessMutations(activeBusinessId, [
      { entity: 'invoices', action: 'update', record: updatedInvoice },
      statsMutationFor({ invoices: nextInvoices }),
    ])) {
      addToast('error', 'The invoice reminder status could not be saved.');
      return;
    }
    setInvoices(nextInvoices);
    addToast('info', `Payment reminder sent to ${invoice.client} for invoice ${invoice.invoiceNumber}`);
  };

  const handleMarkInvoicePaid = async (invoiceId: string) => {
    const invoice = invoices.find((candidate) => candidate.id === invoiceId);
    if (!invoice) return;
    const updatedInvoice = { ...invoice, status: 'paid' as const, isOverdue: false };
    const nextInvoices = invoices.map((candidate) => candidate.id === invoiceId ? updatedInvoice : candidate);
    if (!await persistBusinessMutations(activeBusinessId, [
      { entity: 'invoices', action: 'update', record: updatedInvoice },
      statsMutationFor({ invoices: nextInvoices }),
    ])) {
      addToast('error', 'The invoice status could not be saved.');
      return;
    }
    setInvoices(nextInvoices);
    addToast('success', 'Invoice marked as paid! Revenue ledger updated.');
  };

  const handleNewInvoice = async (newInvData: Omit<InvoiceItem, 'id'>) => {
    const newInv: InvoiceItem = {
      ...newInvData,
      id: `inv-${crypto.randomUUID()}`,
    };
    const nextInvoices = [newInv, ...invoices];
    if (!await persistBusinessMutations(activeBusinessId, [
      { entity: 'invoices', action: 'create', record: newInv },
      statsMutationFor({ invoices: nextInvoices }),
    ])) {
      addToast('error', 'The invoice could not be saved.');
      return;
    }
    setInvoices(nextInvoices);
    addToast('success', `Issued invoice ${newInv.invoiceNumber} for $${newInv.amount.toLocaleString()}`);
  };

  // Bills & Payables Handlers
  const handlePayBill = async (billId: string) => {
    const billToPay = bills.find((bill) => bill.id === billId);
    if (!billToPay) return;
    const updatedBill = { ...billToPay, status: 'paid' as const };
    const nextBills = bills.map((bill) => bill.id === billId ? updatedBill : bill);
    if (!await persistBusinessMutations(activeBusinessId, [
      { entity: 'bills', action: 'update', record: updatedBill },
      statsMutationFor({ bills: nextBills }),
    ])) {
      addToast('error', 'The bill status could not be saved.');
      return;
    }
    setBills(nextBills);
    addToast('success', `Settled bill for ${billToPay.vendor} ($${billToPay.amount.toLocaleString()})`);
  };

  const handleNewBill = async (newBillData: Omit<BillItem, 'id'>) => {
    const newBill: BillItem = {
      ...newBillData,
      id: `bill-${crypto.randomUUID()}`,
    };
    const nextBills = [newBill, ...bills];
    if (!await persistBusinessMutations(activeBusinessId, [
      { entity: 'bills', action: 'create', record: newBill },
      statsMutationFor({ bills: nextBills }),
    ])) {
      addToast('error', 'The bill could not be saved.');
      return;
    }
    setBills(nextBills);
    addToast('success', `Logged bill for ${newBill.vendor} ($${newBill.amount.toLocaleString()})`);
  };

  const handleSaveProfile = async (nextProfile: BusinessProfile) => {
    if (!await persistBusinessMutations(activeBusinessId, [{ entity: 'profile', action: 'update', record: nextProfile }])) {
      addToast('error', 'The business profile could not be saved.');
      return;
    }
    setBusinessProfile(nextProfile);
    addToast('success', 'Entity profile settings successfully saved!');
  };

  // Payroll Handlers
  const handleRunPayrollConfirm = () => {
    addToast('info', 'Payroll is recorded in this local demo only. No direct deposit or tax filing was submitted.');
  };

  const handleViewPayStub = (employee: EmployeePayroll) => {
    setPayStubModalEmployee(employee);
  };

  // Global Actions & Exports
  const handleExportData = async (dataset: 'inventory' | 'invoices' | 'bills' | 'payroll' | 'taxes' | 'summary') => {
    try {
      const result = await window.ipc.invoke('fingage:businessExport', {
        businessId: activeBusinessId,
        dataset,
        format: 'csv',
      });
      if (result.success) addToast('success', `${dataset} records exported as CSV.`);
    } catch (error) {
      console.error('[fingage] failed to export business records:', error);
      addToast('error', error instanceof Error ? error.message : 'The business records could not be exported.');
    }
  };

  return (
    <div className="fingage-root min-h-screen bg-slate-50 text-slate-800 flex flex-col font-sans selection:bg-indigo-500/20">
      {/* Fixed/Sticky utility header; primary navigation lives in the side rail. */}
      <TopNavBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onOpenUpgradeModal={() => setUpgradePlanModalOpen(true)}
        onOpenIntegrations={() => void window.rowboat.integrations.open()}
        onOpenSupport={() => {
          const metrics: Record<string, number | string> = {};
          const context = { screen: activeTab, businessId: activeBusinessId, metrics };
          // Directly dispatch host action to open support panel
          window.dispatchEvent(new CustomEvent('rowboat:host-action', { detail: { action: 'support:open', context } }));
          // Then invoke the normal host API if available
          if (window.rowboat?.support?.open) {
            void window.rowboat.support.open(context);
          }
          if (activeTab === 'overview' || activeTab === 'reports') {
            Object.assign(metrics, {
              totalRevenue: operatingStats.totalRevenue,
              expectedIncome: operatingStats.expectedIncome,
              expectedExpenses: operatingStats.expectedExpenses,
              projectedProfit: operatingStats.projectedProfit,
              lowStockAlertsCount: operatingStats.lowStockAlertsCount,
            });
          } else if (activeTab === 'inventory') {
            Object.assign(metrics, {
              inventoryItemCount: inventoryItems.length,
              totalUnitsOnHand: inventoryItems.reduce((total, item) => total + item.inStock, 0),
              lowStockAlertsCount: lowStockActions.length,
            });
          } else if (activeTab === 'income') {
            Object.assign(metrics, {
              outstandingInvoiceCount: invoices.filter((invoice) => invoice.status !== 'paid').length,
              expectedIncome: operatingStats.expectedIncome,
            });
          } else if (activeTab === 'expenses') {
            Object.assign(metrics, {
              pendingBillCount: bills.filter((bill) => bill.status === 'pending').length,
              expectedExpenses: operatingStats.expectedExpenses,
            });
          } else if (activeTab === 'payroll') {
            Object.assign(metrics, {
              employeeCount: employees.length,
              totalMonthlyPayroll: operatingStats.totalMonthlyPayroll,
              totalTaxesWithheld: operatingStats.totalTaxesWithheld,
            });
          } else {
            Object.assign(metrics, {
              businessName: businessProfile.businessName,
              currency: businessProfile.currency,
            });
          }
          void window.rowboat.support.open({
            screen: activeTab,
            businessId: activeBusinessId,
            metrics,
          });
        }}
      />

      <div className="w-full max-w-[1536px] mx-auto px-4 sm:px-6 lg:px-8 pt-5">
        {persistenceIssue ? (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
            {persistenceIssue}
          </p>
        ) : !businessLoaded ? (
          <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-600">
            Loading saved FinGage records…
          </p>
        ) : null}
      </div>

      {/* Main Container Layout */}
      <div className="flex-1 flex w-full max-w-[1536px] mx-auto px-4 sm:px-6 lg:px-8 py-8 gap-8">
        {/* Left Side Navigation */}
        <SideNavBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          lowStockCount={lowStockActions.length}
          businessName={businessProfile.businessName}
          businesses={businesses}
          activeBusinessId={activeBusinessId}
          onBusinessChange={(businessId) => void handleBusinessChange(businessId)}
          onCreateBusiness={(name) => void handleCreateBusiness(name)}
          persistenceStorage={persistenceStorage}
        />

        {/* Dynamic Screen Viewport Area */}
        <main className="flex-1 min-w-0 pb-16">
          {activeTab === 'overview' && (
            <OverviewScreen
              stats={operatingStats}
              invoices={invoices}
              bills={bills}
              setActiveTab={setActiveTab}
              onSendReminder={handleSendReminderClick}
              onReviewBills={() => setBillsModalOpen(true)}
              onViewAllInvoices={() => setInvoicesModalOpen(true)}
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryScreen
              key={activeBusinessId}
              stats={operatingStats}
              items={inventoryItems}
              alerts={lowStockActions}
              restockOrders={restockOrders}
              movementHistory={inventoryMovements}
              businessLoaded={businessLoaded && !persistenceIssue}
              availability={inventoryAvailability}
              availabilityIssue={availabilityIssue}
              onConfigureAvailability={handleConfigureAvailability}
              onMutateAvailabilityCommitment={handleAvailabilityCommitmentMutation}
              onOpenNewItemModal={() => setNewItemModalOpen(true)}
              onOpenRestockModal={handleRestockClick}
              onReceiveRestockOrder={handleReceiveRestockOrder}
              onExportInventory={() => void handleExportData('inventory')}
              onViewAllAlerts={() => addToast('info', `Displaying all ${lowStockActions.length} buffer alerts.`)}
              onCommitInventoryMovement={handleCommitInventoryMovement}
            />
          )}

          {activeTab === 'payroll' && (
            <PayrollScreen
              stats={operatingStats}
              employees={employees}
              deadlines={deadlines}
              onRunPayroll={() => setRunPayrollModalOpen(true)}
              onExportTaxForms={() => void handleExportData('payroll')}
              onViewPayStub={handleViewPayStub}
              onViewAllPayStubs={() => addToast('info', 'Viewing all employee records.')}
              onConfigureAutoPay={() => addToast('info', 'Automatic tax filing is not available in this demo. Review deadlines with a qualified tax professional.')}
            />
          )}

          {activeTab === 'income' && (
            <IncomeScreen
              invoices={invoices}
              stats={operatingStats}
              onSendReminder={handleSendReminderClick}
              onNewInvoice={handleNewInvoice}
              onMarkPaid={handleMarkInvoicePaid}
              onExportInvoices={() => void handleExportData('invoices')}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpensesScreen
              bills={bills}
              stats={operatingStats}
              onPayBill={handlePayBill}
              onNewBill={handleNewBill}
              onExportBills={() => void handleExportData('bills')}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsScreen
              stats={operatingStats}
              onExportReport={() => void handleExportData('summary')}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileSettingsScreen
              profile={businessProfile}
              onOpenUpgradeModal={() => setUpgradePlanModalOpen(true)}
              onSaveProfile={handleSaveProfile}
            />
          )}
        </main>
      </div>

      {/* Global Interactive Modals */}
      <NewItemModal
        isOpen={newItemModalOpen}
        onClose={() => setNewItemModalOpen(false)}
        onAddItem={handleAddNewItem}
      />

      <RestockModal
        key={restockModalItem?.id ?? 'closed'}
        item={restockModalItem}
        isOpen={!!restockModalItem}
        onClose={() => setRestockModalItem(null)}
        onConfirmRestock={handleConfirmRestock}
      />

      <RunPayrollModal
        isOpen={runPayrollModalOpen}
        onClose={() => setRunPayrollModalOpen(false)}
        employees={employees}
        stats={stats}
        onConfirmPayroll={handleRunPayrollConfirm}
      />

      <PayStubModal
        employee={payStubModalEmployee}
        isOpen={!!payStubModalEmployee}
        onClose={() => setPayStubModalEmployee(null)}
        onPrintOrDownload={() => {
          addToast('info', `Pay-stub downloads are not available in this demo. No file was created for ${payStubModalEmployee?.name}.`);
          setPayStubModalEmployee(null);
        }}
      />

      <SendReminderModal
        invoice={sendReminderModalInvoice}
        isOpen={!!sendReminderModalInvoice}
        onClose={() => setSendReminderModalInvoice(null)}
        onConfirmSend={handleConfirmSendReminder}
      />

      <InvoicesModal
        invoices={invoices}
        isOpen={invoicesModalOpen}
        onClose={() => setInvoicesModalOpen(false)}
        onSendReminder={handleSendReminderClick}
        onMarkPaid={handleMarkInvoicePaid}
      />

      <BillsModal
        bills={bills}
        isOpen={billsModalOpen}
        onClose={() => setBillsModalOpen(false)}
        onPayBill={handlePayBill}
      />

      <UpgradePlanModal
        isOpen={upgradePlanModalOpen}
        onClose={() => setUpgradePlanModalOpen(false)}
        onSelectPlan={(plan) => {
          addToast('success', `Plan updated to ${plan}! Features are now unlocked.`);
          setUpgradePlanModalOpen(false);
        }}
      />

      <RowboatHostPanel />

      {/* Global Toast Notification Container */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />
    </div>
  );
}
