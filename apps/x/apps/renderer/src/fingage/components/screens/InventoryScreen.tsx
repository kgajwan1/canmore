import React, { useRef, useState } from 'react';
import type { InventoryItem, InventoryMovement, LowStockActionItem, RestockOrder, BusinessStats } from '../../types';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { InventoryAvailabilitySettings } from '../InventoryAvailabilitySettings';
import { 
  Download, 
  Plus, 
  Package, 
  Layers, 
  AlertTriangle, 
  TrendingUp, 
  Minus, 
  Printer, 
  Coffee, 
  PenTool, 
  Truck, 
  Box, 
  Mouse, 
  ShoppingCart,
  CheckCircle,
  Search,
  ChevronDown,
  Pencil,
} from 'lucide-react';

type InventoryAction = InventoryMovement['action'] | 'set';

interface InventoryScreenProps {
  stats: BusinessStats;
  items: InventoryItem[];
  alerts: LowStockActionItem[];
  restockOrders: RestockOrder[];
  movementHistory: InventoryMovement[];
  availability: IPCChannels['fingage:availabilityLoad']['res'];
  availabilityIssue: string | null;
  onConfigureAvailability: (name: string) => Promise<void>;
  onMutateAvailabilityCommitment: (
    mutation: IPCChannels['fingage:availabilityCommitmentMutate']['req']['mutation'],
  ) => Promise<void>;
  onOpenNewItemModal: () => void;
  onOpenRestockModal: (item: LowStockActionItem) => void;
  onReceiveRestockOrder: (orderId: string) => void;
  onExportInventory: () => void;
  onViewAllAlerts: () => void;
  onCommitInventoryMovement: (
    command: Omit<IPCChannels['fingage:inventoryMovementCommit']['req'], 'businessId' | 'restockOrderId'>,
  ) => Promise<boolean>;
}

export const InventoryScreen: React.FC<InventoryScreenProps> = ({
  stats,
  items,
  alerts,
  restockOrders,
  movementHistory,
  availability,
  availabilityIssue,
  onConfigureAvailability,
  onMutateAvailabilityCommitment,
  onOpenNewItemModal,
  onOpenRestockModal,
  onReceiveRestockOrder,
  onExportInventory,
  onViewAllAlerts,
  onCommitInventoryMovement,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [tableSearch] = useState<string>('');
  const [scanValue, setScanValue] = useState('');
  const [resolvedItem, setResolvedItem] = useState<InventoryItem | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [selectedAction, setSelectedAction] = useState<InventoryAction>('receive');
  const [movementQuantity, setMovementQuantity] = useState('24');
  const [movementReason, setMovementReason] = useState('');
  const [reviewingMovement, setReviewingMovement] = useState(false);
  const [savingMovement, setSavingMovement] = useState(false);
  const [movementError, setMovementError] = useState<string | null>(null);
  const savingMovementRef = useRef(false);
  const movementSectionRef = useRef<HTMLElement>(null);
  const movementQuantityRef = useRef<HTMLInputElement>(null);
  const focusMovementOnMenuClose = useRef(false);

  const openItemMovement = (item: InventoryItem, action: 'receive' | 'remove' | 'set') => {
    if (savingMovementRef.current) return;
    setScanValue(item.barcode?.trim() || item.sku);
    setResolvedItem(item);
    setSelectedAction(action);
    setMovementQuantity(action === 'set' ? String(item.inStock) : '1');
    setMovementReason('');
    setReviewingMovement(false);
    setLookupError(null);
    setMovementError(null);
    focusMovementOnMenuClose.current = true;
  };

  const cancelMovement = () => {
    if (savingMovementRef.current) return;
    setScanValue('');
    setResolvedItem(null);
    setMovementReason('');
    setReviewingMovement(false);
    setLookupError(null);
    setMovementError(null);
  };

  const categories = ['All', 'Office Supplies', 'Pantry', 'Packaging', 'IT Equipment'];

  const filteredItems = items.filter(item => {
    const matchesCategory = selectedCategory === 'All' || item.category === selectedCategory;
    const matchesSearch = item.name.toLowerCase().includes(tableSearch.toLowerCase()) || 
                          item.sku.toLowerCase().includes(tableSearch.toLowerCase()) ||
                          (item.barcode ?? '').toLowerCase().includes(tableSearch.toLowerCase());
    return matchesCategory && matchesSearch;
  });
  const openRestockOrders = restockOrders.filter((order) => order.status === 'ordered');
  const resolveBarcode = () => {
    const normalized = scanValue.trim().toUpperCase();
    if (!normalized) {
      setResolvedItem(null);
      setLookupError('Scan or enter a barcode or SKU.');
      return;
    }
    const matches = items.filter((item) =>
      item.barcode?.toUpperCase() === normalized || item.sku.toUpperCase() === normalized,
    );
    if (matches.length !== 1) {
      setResolvedItem(null);
      setLookupError(matches.length ? 'This barcode matches multiple inventory items.' : 'No inventory item matched that barcode or SKU.');
      return;
    }
    setResolvedItem(matches[0]);
    if (selectedAction === 'set') setMovementQuantity(String(matches[0].inStock));
    setLookupError(null);
    setReviewingMovement(false);
  };

  const settingStockCount = selectedAction === 'set';
  const quantity = Number(movementQuantity);
  const quantityValid = movementQuantity.trim() !== '' && Number.isSafeInteger(quantity) &&
    (settingStockCount ? quantity >= 0 : quantity !== 0 && (selectedAction === 'adjust' || quantity > 0));
  const movementDelta = settingStockCount
    ? quantity - (resolvedItem?.inStock ?? 0)
    : selectedAction === 'adjust' || selectedAction === 'receive' ? quantity : -quantity;
  const quantityError = !quantityValid
    ? settingStockCount ? 'Enter a whole-number stock count of zero or more.'
      : selectedAction === 'adjust' ? 'Enter a non-zero whole-number adjustment.' : 'Enter a positive whole-number quantity.'
    : settingStockCount && resolvedItem && movementDelta === 0
      ? 'The stock count is unchanged.'
      : resolvedItem && resolvedItem.inStock + movementDelta < 0
        ? 'This action would reduce stock below zero.'
        : null;

  const commitMovement = async () => {
    if (savingMovementRef.current || !resolvedItem || (selectedAction !== 'sell' && !reviewingMovement) || quantityError) return;
    savingMovementRef.current = true;
    setSavingMovement(true);
    setMovementError(null);
    try {
      const saved = await onCommitInventoryMovement({
        barcode: scanValue.trim(),
        action: settingStockCount ? 'adjust' : selectedAction,
        quantity: settingStockCount ? movementDelta : quantity,
        reason: movementReason.trim() || 'Manual inventory movement',
        ...(settingStockCount ? { expectedOnHand: resolvedItem.inStock } : {}),
      });
      if (!saved) {
        setMovementError('The stock movement could not be saved. Review the details and try again.');
        return;
      }
      setScanValue('');
      setResolvedItem(null);
      setMovementReason('');
      setMovementQuantity(selectedAction === 'receive' ? '24' : '1');
      setReviewingMovement(false);
      setLookupError(null);
    } catch (error) {
      setMovementError(error instanceof Error ? error.message : 'The stock movement could not be saved.');
    } finally {
      savingMovementRef.current = false;
      setSavingMovement(false);
    }
  };

  const getItemIcon = (iconType: string) => {
    switch (iconType) {
      case 'print':
        return <Printer size={16} />;
      case 'coffee_maker':
        return <Coffee size={16} />;
      case 'edit':
        return <PenTool size={16} />;
      case 'local_shipping':
        return <Truck size={16} />;
      case 'mouse':
        return <Mouse size={16} />;
      default:
        return <Box size={16} />;
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-200">
      {/* Header with Title and Geometric Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5">
            <span className="px-2.5 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold rounded-full uppercase tracking-wider">
              Asset Tracking
            </span>
            <span className="text-xs text-slate-400 font-medium">Local stock tracking</span>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
            Inventory &amp; Warehousing
          </h1>
          <p className="text-sm md:text-base text-slate-500 mt-1">
            Monitor stock thresholds, review reorder requests, and record supplier deliveries.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            id="export-inventory-btn"
            onClick={onExportInventory}
            className="flex items-center gap-2 px-4 py-2.5 border border-slate-200 rounded-xl text-slate-700 hover:bg-slate-50 active:scale-98 transition-colors text-xs font-bold bg-white shadow-xs cursor-pointer"
          >
            <Download size={15} />
            <span>Export CSV</span>
          </button>
          
          <button
            id="new-item-inventory-btn"
            onClick={onOpenNewItemModal}
            className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 active:scale-98 transition-colors text-xs font-bold shadow-md shadow-indigo-100 cursor-pointer"
          >
            <Plus size={15} />
            <span>Add New SKU</span>
          </button>
        </div>
      </div>

      <InventoryAvailabilitySettings
        key={`${availability.location?.id ?? 'unconfigured'}:${availability.location?.name ?? ''}`}
        items={items}
        availability={availability}
        availabilityIssue={availabilityIssue}
        onConfigure={onConfigureAvailability}
        onMutateCommitment={onMutateAvailabilityCommitment}
      />

      <section ref={movementSectionRef} aria-label="Barcode stock movement" className="scroll-mt-24 bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <Package size={16} className="text-indigo-600" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">Update inventory</h2>
            <p className="text-xs text-slate-500">Click an item in the ledger or scan its barcode. Stock changes only after you review and confirm an action.</p>
          </div>
        </div>
        <fieldset disabled={savingMovement} className="min-w-0 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-[2fr_1fr_0.7fr_auto] gap-3 items-end">
          <div>
            <label htmlFor="inventory-barcode-scan" className="block text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">Barcode or SKU</label>
            <div className="relative">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                id="inventory-barcode-scan"
                value={scanValue}
                onChange={(event) => {
                  setScanValue(event.target.value);
                  setResolvedItem(null);
                  setReviewingMovement(false);
                  setLookupError(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    resolveBarcode();
                  }
                }}
                placeholder="Scan barcode or type SKU"
                className="w-full pl-9 pr-3 py-2.5 border border-slate-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>
          </div>
          <div>
            <label htmlFor="inventory-movement-action" className="block text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">Action</label>
            <select
              id="inventory-movement-action"
              value={selectedAction}
              onChange={(event) => {
                const action = event.target.value as InventoryAction;
                setSelectedAction(action);
                setMovementQuantity(action === 'set' ? String(resolvedItem?.inStock ?? 0) : action === 'receive' ? '24' : '1');
                setReviewingMovement(false);
              }}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
            >
              <option value="receive">Receive</option>
              <option value="sell">Sell</option>
              <option value="remove">Remove</option>
              <option value="adjust">Adjust (signed qty)</option>
              <option value="set">Set stock count</option>
              <option value="transfer">Transfer out</option>
            </select>
          </div>
          <div>
            <label htmlFor="inventory-movement-quantity" className="block text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">{settingStockCount ? 'New stock count' : 'Quantity'}</label>
            <input
              id="inventory-movement-quantity"
              ref={movementQuantityRef}
              type="number"
              step="1"
              min={settingStockCount ? 0 : selectedAction === 'adjust' && resolvedItem ? -resolvedItem.inStock : 1}
              max={
                resolvedItem && ['sell', 'remove', 'transfer'].includes(selectedAction)
                  ? resolvedItem.inStock
                  : undefined
              }
              value={movementQuantity}
              onChange={(event) => {
                setMovementQuantity(event.target.value);
                setReviewingMovement(false);
              }}
              className="w-full p-2.5 border border-slate-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
            />
          </div>
          <button
            type="button"
            onClick={resolveBarcode}
            className="px-4 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-black cursor-pointer"
          >
            Resolve item
          </button>
        </div>

        {settingStockCount && (
          <p className="text-xs text-slate-500">Enter the actual number of units on hand. This sets the stock count, rather than adding or removing that many units.</p>
        )}
        {selectedAction === 'adjust' && (
          <p className="text-xs text-slate-500">Quantity is a signed change, not the final stock count: positive adds units; negative removes units.</p>
        )}
        {lookupError && <p role="alert" className="mt-3 text-xs font-semibold text-rose-600">{lookupError}</p>}
        {movementError && <p role="alert" className="text-xs font-semibold text-rose-600">{movementError}</p>}
        {resolvedItem && (
          <div className="mt-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-indigo-600">Resolved item</div>
                <div className="mt-1 text-sm font-bold text-slate-900">{resolvedItem.name}</div>
                <div className="mt-0.5 text-[11px] font-mono text-slate-500">{resolvedItem.sku} · {resolvedItem.barcode ?? 'SKU lookup'}</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">On hand</div>
                <div className="text-sm font-bold text-slate-900">{resolvedItem.inStock.toLocaleString()} units</div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
              <div>
                <label htmlFor="inventory-movement-reason" className="block text-[10px] font-bold uppercase tracking-widest text-slate-400 mb-1.5">Reason / reference</label>
                <input
                  id="inventory-movement-reason"
                  value={movementReason}
                  onChange={(event) => {
                    setMovementReason(event.target.value);
                    setReviewingMovement(false);
                  }}
                  placeholder="e.g. PO-1842 or retail sale"
                  className="w-full p-2.5 border border-slate-200 rounded-xl text-xs focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={cancelMovement}
                  className="px-4 py-2.5 border border-slate-200 bg-white text-slate-600 rounded-xl text-xs font-bold hover:bg-slate-50 cursor-pointer"
                >
                  Cancel movement
                </button>
                {selectedAction === 'sell' ? (
                  <button
                    type="button"
                    disabled={Boolean(quantityError)}
                    onClick={() => void commitMovement()}
                    className="px-4 py-2.5 bg-emerald-700 text-white rounded-xl text-xs font-bold hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {savingMovement ? 'Saving…' : `Confirm sell ${Math.abs(quantity)} unit(s)`}
                  </button>
                ) : !reviewingMovement ? (
                  <button
                    type="button"
                    disabled={Boolean(quantityError)}
                    onClick={() => setReviewingMovement(true)}
                    className="px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Review movement
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={Boolean(quantityError)}
                    onClick={() => void commitMovement()}
                    className="px-4 py-2.5 bg-emerald-700 text-white rounded-xl text-xs font-bold hover:bg-emerald-800 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {savingMovement ? 'Saving…' : settingStockCount ? `Confirm stock count ${quantity}` : `Confirm ${selectedAction} ${Math.abs(quantity)} unit(s)`}
                  </button>
                )}
              </div>
            </div>
            {quantityError && <p role="alert" className="mt-2 text-xs font-semibold text-rose-600">{quantityError}</p>}
            {(selectedAction === 'sell' || reviewingMovement) && !quantityError && (
              <p className="mt-2 text-xs text-slate-600">
                Review: {settingStockCount ? 'set stock count' : `${selectedAction} ${Math.abs(quantity)} unit(s)`} of {resolvedItem.name}; on hand will become {(resolvedItem.inStock + movementDelta).toLocaleString()}.
                {movementReason.trim() ? ` Reason: ${movementReason.trim()}.` : ''}
              </p>
            )}
          </div>
        )}
        </fieldset>

        <div className="mt-5 border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Recent stock movements</h3>
            <span className="text-[10px] text-slate-400">{movementHistory.length} shown</span>
          </div>
          {movementHistory.length > 0 ? (
            <div className="space-y-2">
              {movementHistory.slice(0, 5).map((movement) => (
                <div key={movement.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-3 py-2 text-[11px]">
                  <div>
                    <span className="font-bold text-slate-800">{movement.itemName}</span>
                    <span className="ml-2 capitalize text-slate-500">{movement.action}</span>
                    <span className="ml-2 text-slate-400">{movement.reason}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`font-bold tabular-nums ${movement.quantityDelta > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {movement.quantityDelta > 0 ? '+' : ''}{movement.quantityDelta}
                    </span>
                    <time className="text-slate-400" dateTime={movement.occurredAt}>{new Date(movement.occurredAt).toLocaleString()}</time>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-400">No stock movements recorded yet.</p>
          )}
        </div>
      </section>

      {/* Metrics Grid (3 Geometric Balance Cards) */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Metric 1: Total Items */}
        <div className="bg-white rounded-3xl p-7 border border-slate-200 shadow-sm flex flex-col justify-between relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">
              Total In Stock
            </span>
            <div className="w-8 h-8 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center">
              <Package size={16} />
            </div>
          </div>
          <div className="text-4xl font-bold text-slate-900 my-2 tabular-nums">
            {stats.totalInventoryItems.toLocaleString()}
          </div>
          <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold mt-2">
            <span className="bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
              <TrendingUp size={12} />
              +2.4% velocity
            </span>
          </div>
        </div>

        {/* Metric 2: Total SKUs */}
        <div className="bg-white rounded-3xl p-7 border border-slate-200 shadow-sm flex flex-col justify-between relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">
              Active Catalog SKUs
            </span>
            <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center">
              <Layers size={16} />
            </div>
          </div>
          <div className="text-4xl font-bold text-slate-900 my-2 tabular-nums">
            {stats.totalSkus}
          </div>
          <div className="flex items-center gap-2 text-slate-500 text-xs font-semibold mt-2">
            <span className="bg-slate-100 px-2 py-0.5 rounded-full flex items-center gap-1">
              <Minus size={12} />
              All units active
            </span>
          </div>
        </div>

        {/* Metric 3: Low Stock Alerts */}
        <div className="bg-white rounded-3xl p-7 border border-rose-200 shadow-sm flex flex-col justify-between relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-rose-600 uppercase tracking-widest">
              Low Stock Reorders
            </span>
            <div className="w-8 h-8 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
              <AlertTriangle size={16} />
            </div>
          </div>
          <div className="text-4xl font-bold text-rose-600 my-2 flex items-baseline gap-2 tabular-nums">
            {alerts.length}
            <span className="text-xs font-semibold text-slate-500">items below buffer</span>
          </div>
          <div className="flex items-center gap-2 text-rose-700 text-xs font-bold mt-2">
            <span className="bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-full flex items-center gap-1">
              Action recommended
            </span>
          </div>
        </div>
      </section>

      {/* Main Content Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2">
        {/* Left Column: Most Used Items Table (8 cols on lg) */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-widest">
                Storage Telemetry
              </span>
              <h2 className="text-xl font-bold text-slate-900">
                Live Inventory Ledger
              </h2>
            </div>
            
            <div className="flex items-center gap-2">
              <div className="flex bg-slate-100 p-1 rounded-2xl border border-slate-200/60 text-xs">
                {categories.slice(0, 3).map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-3 py-1 rounded-xl font-semibold transition-all cursor-pointer ${
                      selectedCategory === cat
                        ? 'bg-white text-indigo-600 shadow-xs border border-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <button 
                id="view-all-inventory-table-btn"
                onClick={() => setSelectedCategory('All')} 
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 whitespace-nowrap pl-1 cursor-pointer"
              >
                Reset Filter
              </button>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-100">
                    <th className="py-3.5 px-5 text-[10px] font-bold text-slate-400 tracking-widest uppercase">
                      Item &amp; Description
                    </th>
                    <th className="py-3.5 px-5 text-[10px] font-bold text-slate-400 tracking-widest uppercase">
                      SKU Code
                    </th>
                    <th className="py-3.5 px-5 text-[10px] font-bold text-slate-400 tracking-widest uppercase">
                      Barcode
                    </th>
                    <th className="py-3.5 px-5 text-[10px] font-bold text-slate-400 tracking-widest uppercase">
                      Category
                    </th>
                    <th className="py-3.5 px-5 text-[10px] font-bold text-slate-400 tracking-widest uppercase text-right">
                      In Stock
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredItems.map((item) => (
                    <tr 
                      key={item.id} 
                      className="hover:bg-slate-50/80 transition-colors group"
                    >
                      <td className="py-4 px-5">
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <button
                              type="button"
                              aria-label={`Actions for ${item.name}`}
                              disabled={savingMovement}
                              className="flex w-full items-center gap-3 rounded-lg text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-wait disabled:opacity-50"
                            >
                              <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-colors shrink-0">
                                {getItemIcon(item.iconType)}
                              </span>
                              <span>
                                <span className="font-bold text-slate-900 block">{item.name}</span>
                                <span className="text-[10px] text-slate-400">Unit price: ${item.unitPrice.toFixed(2)}</span>
                              </span>
                              <ChevronDown size={14} className="ml-auto shrink-0 text-slate-400" />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="start"
                            className="border border-slate-200 bg-white text-slate-700 shadow-lg"
                            onCloseAutoFocus={(event) => {
                              if (!focusMovementOnMenuClose.current) return;
                              event.preventDefault();
                              focusMovementOnMenuClose.current = false;
                              movementSectionRef.current?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
                              movementQuantityRef.current?.focus({ preventScroll: true });
                              movementQuantityRef.current?.select();
                            }}
                          >
                            <DropdownMenuItem onSelect={() => openItemMovement(item, 'receive')}>
                              <Plus size={14} /> Add units
                            </DropdownMenuItem>
                            <DropdownMenuItem disabled={item.inStock === 0} onSelect={() => openItemMovement(item, 'remove')}>
                              <Minus size={14} /> Remove units
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => openItemMovement(item, 'set')}>
                              <Pencil size={14} /> Edit quantity
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                      <td className="py-4 px-5 text-slate-500 font-mono text-xs">
                        {item.sku}
                      </td>
                      <td className="py-4 px-5 text-slate-500 font-mono text-xs">
                        {item.barcode ?? '—'}
                      </td>
                      <td className="py-4 px-5">
                        <span className="px-2.5 py-1 bg-slate-100 text-slate-700 rounded-lg text-[11px] font-semibold border border-slate-200">
                          {item.category}
                        </span>
                      </td>
                      <td className="py-4 px-5 text-right font-bold text-sm text-slate-900 tabular-nums">
                        {item.inStock.toLocaleString()}
                      </td>
                    </tr>
                  ))}

                  {filteredItems.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400 text-xs font-medium">
                        No inventory items found matching your filter criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium">Showing {filteredItems.length} warehouse items</span>
              <span className="flex items-center gap-1.5 text-emerald-700 font-bold">
                <CheckCircle size={14} /> Saved to database
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Low Stock Action Needed (4 cols on lg) */}
        <div className="lg:col-span-4 space-y-4">
          <div className="flex items-center gap-2">
            <AlertTriangle size={18} className="text-rose-500" />
            <h2 className="text-xl font-bold text-slate-900">
              Reorder Buffer Actions
            </h2>
          </div>

          {openRestockOrders.length > 0 && (
            <section className="bg-white rounded-3xl border border-indigo-200 p-5 space-y-3 shadow-sm" aria-label="Open restock orders">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-600">Open restock requests</span>
                <p className="mt-1 text-xs text-slate-500">Place requests with suppliers separately. Record delivery here to update inventory.</p>
              </div>
              {openRestockOrders.map((order) => (
                <div key={order.id} className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{order.itemName}</p>
                      <p className="text-[10px] font-mono text-slate-400">{order.sku} · {order.supplier}</p>
                    </div>
                    <span className="text-xs font-bold text-indigo-600">+{order.quantity} units</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onReceiveRestockOrder(order.id)}
                    className="mt-3 w-full rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white hover:bg-indigo-700 cursor-pointer"
                  >
                    Record supplier delivery
                  </button>
                </div>
              ))}
            </section>
          )}

          <div className="bg-white rounded-3xl border border-slate-200 p-5 flex flex-col gap-3.5 shadow-sm">
            {alerts.slice(0, 3).map((alert) => {
              const isCritical = alert.severity === 'critical';

              return (
                <div
                  key={alert.id}
                  className="bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80 flex flex-col gap-3 hover:border-slate-300 transition-all"
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <span className={`text-[10px] font-bold uppercase tracking-wider block ${isCritical ? 'text-rose-600' : 'text-amber-600'}`}>
                        {isCritical ? 'Critical Threshold' : 'Buffer Alert'}
                      </span>
                      <h3 className="text-xs font-bold text-slate-900 mt-0.5">
                        {alert.name}
                      </h3>
                      <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                        {alert.sku}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className={`text-base font-bold tabular-nums ${isCritical ? 'text-rose-600' : 'text-amber-600'}`}>
                        {alert.inStock}{' '}
                        <span className="text-[10px] font-normal text-slate-400">units</span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        Min: {alert.threshold}
                      </div>
                    </div>
                  </div>

                  <button
                    id={`order-restock-btn-${alert.id}`}
                    onClick={() => onOpenRestockModal(alert)}
                    className={`w-full py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs ${
                      isCritical
                        ? 'bg-slate-900 hover:bg-black text-white'
                        : 'bg-indigo-50 hover:bg-indigo-600 hover:text-white text-indigo-600 border border-indigo-200'
                    }`}
                  >
                    <ShoppingCart size={13} />
                    <span>Review reorder request</span>
                  </button>
                </div>
              );
            })}

            {alerts.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500">
                No low-stock items need attention. New alerts appear when stock reaches its threshold.
              </div>
            )}

            <button
              id="view-all-alerts-link"
              onClick={onViewAllAlerts}
              className="text-center text-xs font-bold text-indigo-600 hover:text-indigo-800 transition-colors py-1 cursor-pointer"
            >
              View all {alerts.length} reorder notices
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
