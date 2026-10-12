import { ipc } from '@x/shared';
import type { IPCChannels } from '@x/shared/dist/ipc.js';

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type BusinessMutation = IPCChannels['fingage:businessMutate']['req']['mutations'][number];

type IdentifiedRecord = { id: string };

export function applyFinGageBusinessMutations(
  snapshot: BusinessSnapshot,
  mutations: BusinessMutation[],
): BusinessSnapshot {
  const next = structuredClone(snapshot) as unknown as Record<string, unknown>;

  const validatedMutations = ipc.ipcSchemas['fingage:businessMutate'].req.shape.mutations.parse(mutations);
  for (const mutation of validatedMutations) {
    if (mutation.entity === 'profile' || mutation.entity === 'stats') {
      const current = next[mutation.entity];
      if (mutation.action === 'create' && current !== undefined) {
        throw new Error(`FinGage ${mutation.entity} already exists.`);
      }
      if (mutation.action === 'update' && current === undefined) {
        throw new Error(`FinGage ${mutation.entity} does not exist.`);
      }
      next[mutation.entity] = mutation.record;
      continue;
    }

    const collectionValue = next[mutation.entity];
    const collection = Array.isArray(collectionValue) ? collectionValue as IdentifiedRecord[] : [];
    if (mutation.entity !== 'restockOrders' && !Array.isArray(collectionValue)) {
      throw new Error(`FinGage ${mutation.entity} records are unavailable.`);
    }
    next[mutation.entity] = collection;

    if (mutation.action === 'create') {
      if (collection.some((record) => record.id === mutation.record.id)) {
        throw new Error(`FinGage ${mutation.entity} record ${mutation.record.id} already exists.`);
      }
      collection.unshift(mutation.record);
    } else if (mutation.action === 'update') {
      const index = collection.findIndex((record) => record.id === mutation.record.id);
      if (index < 0) throw new Error(`FinGage ${mutation.entity} record ${mutation.record.id} does not exist.`);
      const existingRecord = collection[index] as IdentifiedRecord & { inStock?: number };
      if (mutation.entity === 'inventoryItems' && existingRecord.inStock !== mutation.record.inStock) {
        throw new Error('Inventory quantity changes must be recorded as inventory movements.');
      }
      collection[index] = mutation.record;
    } else {
      const index = collection.findIndex((record) => record.id === mutation.id);
      if (index < 0) throw new Error(`FinGage ${mutation.entity} record ${mutation.id} does not exist.`);
      collection.splice(index, 1);
    }
  }

  return ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().parse(next);
}
