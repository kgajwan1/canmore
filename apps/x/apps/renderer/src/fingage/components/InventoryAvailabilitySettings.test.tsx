import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InventoryItem } from '../types';
import { InventoryAvailabilitySettings } from './InventoryAvailabilitySettings';

const inventoryItem: InventoryItem = {
  id: 'item-1',
  name: 'Desk Chair',
  sku: 'CHAIR-1',
  barcode: 'CHAIR-1',
  category: 'Office Supplies',
  inStock: 10,
  threshold: 2,
  unitPrice: 99,
  iconType: 'box',
  lastRestocked: 'Today',
};

describe('InventoryAvailabilitySettings', () => {
  afterEach(cleanup);

  it('configures a business location and records a reserved quantity', async () => {
    const onConfigure = vi.fn().mockResolvedValue(undefined);
    const onMutateCommitment = vi.fn().mockResolvedValue(undefined);
    render(
      <InventoryAvailabilitySettings
        items={[inventoryItem]}
        availability={{ location: null, commitments: [] }}
        availabilityIssue={null}
        onConfigure={onConfigure}
        onMutateCommitment={onMutateCommitment}
      />,
    );

    fireEvent.change(screen.getByLabelText('Location name'), { target: { value: 'Main warehouse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Configure location' }));
    await waitFor(() => expect(onConfigure).toHaveBeenCalledWith('Main warehouse'));

    cleanup();
    render(
      <InventoryAvailabilitySettings
        items={[inventoryItem]}
        availability={{ location: { id: 'location-1', name: 'Main warehouse' }, commitments: [] }}
        availabilityIssue={null}
        onConfigure={onConfigure}
        onMutateCommitment={onMutateCommitment}
      />,
    );
    fireEvent.change(screen.getByLabelText('Inventory item'), { target: { value: 'item-1' } });
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add inventory commitment' }));

    await waitFor(() => expect(onMutateCommitment).toHaveBeenCalledWith({
      action: 'create',
      record: expect.objectContaining({
        itemId: 'item-1',
        quantity: 3,
        status: 'reserved',
      }),
    }));
  });

  it('reports availability loading failures', () => {
    render(
      <InventoryAvailabilitySettings
        items={[inventoryItem]}
        availability={{ location: null, commitments: [] }}
        availabilityIssue="Inventory service is unavailable."
        onConfigure={vi.fn()}
        onMutateCommitment={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Inventory service is unavailable.');
  });
});
