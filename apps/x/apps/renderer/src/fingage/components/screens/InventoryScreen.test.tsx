import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_STATS } from '../../data/initialData';
import type { InventoryItem } from '../../types';
import { InventoryScreen } from './InventoryScreen';

const item: InventoryItem = {
  id: 'item-1',
  name: 'Notebook',
  sku: 'NOTE-1',
  barcode: '000000000001',
  category: 'Office Supplies',
  inStock: 10,
  threshold: 4,
  unitPrice: 8,
  iconType: 'edit',
  lastRestocked: 'Today',
};

type Props = ComponentProps<typeof InventoryScreen>;

function renderInventory(overrides: Partial<Props> = {}) {
  const props: Props = {
    stats: INITIAL_STATS,
    items: [item],
    alerts: [],
    restockOrders: [],
    movementHistory: [],
    businessLoaded: true,
    availability: { location: null, commitments: [] },
    availabilityIssue: null,
    onConfigureAvailability: vi.fn().mockResolvedValue(undefined),
    onMutateAvailabilityCommitment: vi.fn().mockResolvedValue(undefined),
    onOpenNewItemModal: vi.fn(),
    onOpenRestockModal: vi.fn(),
    onReceiveRestockOrder: vi.fn(),
    onExportInventory: vi.fn(),
    onViewAllAlerts: vi.fn(),
    onCommitInventoryMovement: vi.fn().mockResolvedValue(true),
    ...overrides,
  };
  return { ...render(<InventoryScreen {...props} />), props };
}

async function chooseAction(action: string, name = item.name) {
  const trigger = screen.getByRole('button', { name: `Actions for ${name}` });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
  await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
}

describe('Inventory item actions', () => {
  afterEach(cleanup);

  it('does not display a fabricated sales velocity', () => {
    renderInventory();
    expect(screen.getByText('Current on-hand quantity')).toBeInTheDocument();
    expect(screen.queryByText(/\+2\.4% velocity/)).not.toBeInTheDocument();
  });

  it.each([
    ['Add units', 'receive', '3', 13, 3],
    ['Remove units', 'remove', '4', 6, 4],
    ['Edit quantity', 'adjust', '8', 8, -2],
    ['Edit quantity', 'adjust', '12', 12, 2],
    ['Edit quantity', 'adjust', '0', 0, -10],
  ])('routes %s through the reviewed stock movement flow (%s %s)', async (label, action, quantity, nextStock, commandQuantity) => {
    const { props } = renderInventory();
    await chooseAction(label);

    const settingStockCount = label === 'Edit quantity';
    const quantityInput = screen.getByLabelText(settingStockCount ? 'New stock count' : 'Quantity');
    expect(screen.getByLabelText('Action')).toHaveValue(settingStockCount ? 'set' : action);
    expect(screen.getByLabelText('Barcode or SKU')).toHaveValue(item.barcode);
    expect(quantityInput).toHaveValue(settingStockCount ? item.inStock : 1);
    await waitFor(() => expect(quantityInput).toHaveFocus());
    fireEvent.change(quantityInput, { target: { value: quantity } });
    fireEvent.change(screen.getByLabelText('Reason / reference'), { target: { value: 'Stock count review' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));

    expect(screen.getByText(new RegExp(`on hand will become ${nextStock}\\.`))).toBeInTheDocument();
    expect(props.onCommitInventoryMovement).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {
      name: settingStockCount ? `Confirm stock count ${quantity}` : `Confirm ${action} ${Math.abs(Number(quantity))} unit(s)`,
    }));
    await waitFor(() => expect(props.onCommitInventoryMovement).toHaveBeenCalledExactlyOnceWith({
      barcode: item.barcode,
      action,
      quantity: commandQuantity,
      reason: 'Stock count review',
      ...(settingStockCount ? { expectedOnHand: item.inStock } : {}),
    }));
    await waitFor(() => expect(screen.queryByLabelText('Reason / reference')).not.toBeInTheDocument());
  });

  it.each([
    ['Add units', '0'],
    ['Add units', '-1'],
    ['Remove units', '11'],
    ['Edit quantity', '-1'],
    ['Edit quantity', '10'],
    ['Edit quantity', '1.5'],
    ['Edit quantity', '9007199254740992'],
    ['Edit quantity', ''],
  ])('rejects invalid %s quantity %s before saving', async (label, quantity) => {
    const { props } = renderInventory();
    await chooseAction(label);
    fireEvent.change(screen.getByLabelText(label === 'Edit quantity' ? 'New stock count' : 'Quantity'), { target: { value: quantity } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review movement' })).toBeDisabled();
    expect(props.onCommitInventoryMovement).not.toHaveBeenCalled();
  });

  it('prefills the actual count and invalidates review when the target changes', async () => {
    const { props } = renderInventory();
    await chooseAction('Edit quantity');
    expect(screen.getByLabelText('New stock count')).toHaveValue(10);
    expect(screen.getByLabelText('New stock count')).toHaveAttribute('min', '0');
    expect(screen.getByText(/Enter the actual number of units on hand/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review movement' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New stock count'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    expect(screen.getByRole('button', { name: 'Confirm stock count 8' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New stock count'), { target: { value: '7' } });
    expect(screen.queryByRole('button', { name: /Confirm stock count/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review movement' })).toBeInTheDocument();
    expect(props.onCommitInventoryMovement).not.toHaveBeenCalled();
  });

  it('preserves signed adjustments in the scan editor', async () => {
    const { props } = renderInventory();
    await chooseAction('Edit quantity');
    fireEvent.change(screen.getByLabelText('Action'), { target: { value: 'adjust' } });
    expect(screen.getByText(/Quantity is a signed change, not the final stock count/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm adjust 3 unit(s)' }));
    await waitFor(() => expect(props.onCommitInventoryMovement).toHaveBeenCalledExactlyOnceWith({
      barcode: item.barcode, action: 'adjust', quantity: -3, reason: 'Manual inventory movement',
    }));
  });

  it('can set stock from zero to a new count', async () => {
    const { props } = renderInventory({ items: [{ ...item, inStock: 0 }] });
    await chooseAction('Edit quantity');
    expect(screen.getByLabelText('New stock count')).toHaveValue(0);
    fireEvent.change(screen.getByLabelText('New stock count'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm stock count 5' }));
    await waitFor(() => expect(props.onCommitInventoryMovement).toHaveBeenCalledExactlyOnceWith({
      barcode: item.barcode, action: 'adjust', quantity: 5, reason: 'Manual inventory movement', expectedOnHand: 0,
    }));
  });

  it('cancels a reviewed change without writing stock', async () => {
    const { props } = renderInventory();
    await chooseAction('Add units');
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel movement' }));
    expect(screen.getByLabelText('Barcode or SKU')).toHaveValue('');
    expect(screen.queryByLabelText('Reason / reference')).not.toBeInTheDocument();
    expect(props.onCommitInventoryMovement).not.toHaveBeenCalled();
  });

  it('uses the SKU for legacy items without a barcode', async () => {
    const { props } = renderInventory({ items: [{ ...item, barcode: undefined }] });
    await chooseAction('Add units');
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm receive 1 unit(s)' }));
    await waitFor(() => expect(props.onCommitInventoryMovement).toHaveBeenCalledWith({
      barcode: item.sku,
      action: 'receive',
      quantity: 1,
      reason: 'Manual inventory movement',
    }));
  });

  it('disables removals for an empty item', async () => {
    renderInventory({ items: [{ ...item, inStock: 0 }] });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Notebook' }), { key: 'ArrowDown' });
    expect(await screen.findByRole('menuitem', { name: 'Remove units' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: 'Add units' })).not.toHaveAttribute('aria-disabled');
  });

  it('locks the editor while saving and prevents duplicate commits', async () => {
    let finish!: (saved: boolean) => void;
    const onCommitInventoryMovement = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    renderInventory({ onCommitInventoryMovement });
    await chooseAction('Add units');
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    const confirm = screen.getByRole('button', { name: 'Confirm receive 1 unit(s)' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(onCommitInventoryMovement).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    expect(screen.getByLabelText('Quantity')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Actions for Notebook' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel movement' })).toBeDisabled();
    await act(async () => finish(true));
    expect(screen.queryByLabelText('Reason / reference')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Notebook' })).toBeEnabled();
  });

  it.each(['returned failure', 'rejected promise'])('keeps a failed change editable for retry (%s)', async (failure) => {
    const onCommitInventoryMovement = failure === 'returned failure'
      ? vi.fn().mockResolvedValue(false)
      : vi.fn().mockRejectedValue(new Error('Database unavailable'));
    renderInventory({ onCommitInventoryMovement });
    await chooseAction('Remove units');
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Reason / reference'), { target: { value: 'Damaged stock' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review movement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove 3 unit(s)' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Quantity')).toHaveValue(3);
    expect(screen.getByLabelText('Reason / reference')).toHaveValue('Damaged stock');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm remove 3 unit(s)' })).toBeEnabled());
    onCommitInventoryMovement.mockResolvedValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove 3 unit(s)' }));
    await waitFor(() => expect(screen.queryByLabelText('Reason / reference')).not.toBeInTheDocument());
    expect(onCommitInventoryMovement).toHaveBeenCalledTimes(2);
  });
});
