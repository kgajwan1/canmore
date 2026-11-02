import type { IPCChannels } from '@x/shared/dist/ipc.js';
import {
  FinGageSupportAvailabilityRequestSchema,
  FinGageBusinessContextQuerySchema,
  FinGageSupportBusinessContextRequestSchema,
  type FinGageBusinessContextQuery,
} from '@x/shared/dist/rowboat-host.js';
import { readFinGageAvailability } from './fingage-availability.js';
import { readFinGageBusinessRecords } from './fingage-business-context.js';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type AvailabilityResult = IPCChannels['fingage:availabilityRead']['res'];
type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type BusinessScope = { ownerId: string; businessId: string };
export type FinGageSupportScope = BusinessScope & { accountEmail: string | null };

interface SupportDependencies {
  resolveOwnerId: () => Promise<string>;
  resolveBusinessPath: (businessId: string) => Promise<BusinessScope & { filePath: string }>;
  isDatabaseConfigured: () => boolean;
  loadBusinessSnapshot: (ownerId: string, businessId: string) => Promise<BusinessSnapshot | null>;
  loadAvailability: (ownerId: string, businessId: string) => Promise<Availability>;
  readInventoryAvailability: (
    ownerId: string, businessId: string, locationId: string, query: string,
  ) => Promise<AvailabilityResult>;
  loadLocalSnapshot: (filePath: string) => Promise<BusinessSnapshot>;
  loadLocalAvailability: (filePath: string) => Promise<Availability>;
  now?: () => number;
}

export function createFinGageSupportAvailabilityHandler(
  readAvailability: (sessionId: string, query: string) => Promise<AvailabilityResult | { error: string }>,
) {
  return async (payload: unknown) => {
    const { sessionId, query } = FinGageSupportAvailabilityRequestSchema.parse(payload);
    return readAvailability(sessionId, query);
  };
}

export function createFinGageSupportBusinessContextHandler(
  readContext: (sessionId: string, input: FinGageBusinessContextQuery) => Promise<unknown>,
) {
  return async (payload: unknown) => {
    const { sessionId, ...input } = FinGageSupportBusinessContextRequestSchema.parse(payload);
    return readContext(sessionId, input);
  };
}

export function createFinGageSupportService(dependencies: SupportDependencies) {
  const scopes = new Map<string, FinGageSupportScope & { touchedAt: number }>();
  const now = dependencies.now ?? Date.now;

  async function authorize(sessionId: string) {
    const scope = scopes.get(sessionId);
    if (!scope || now() - scope.touchedAt > 12 * 60 * 60 * 1000) {
      return { error: 'Open FinGage Support again to refresh its business scope.' };
    }
    if (await dependencies.resolveOwnerId() !== scope.ownerId) {
      throw new Error('The support session is no longer authorized for this business.');
    }
    return scope;
  }

  async function localPath(scope: BusinessScope) {
    const { filePath, ownerId, businessId } = await dependencies.resolveBusinessPath(scope.businessId);
    if (ownerId !== scope.ownerId || businessId !== scope.businessId) {
      throw new Error('The local FinGage business scope has changed.');
    }
    return filePath;
  }

  return {
    authorizeSession: authorize,

    async setContext(sessionId: string, businessId: string, accountEmail: string | null = null): Promise<void> {
      const { ownerId } = await dependencies.resolveBusinessPath(businessId);
      const normalizedEmail = accountEmail?.trim().toLowerCase() ?? null;
      const existing = scopes.get(sessionId);
      if (existing && (existing.ownerId !== ownerId || existing.businessId !== businessId || existing.accountEmail !== normalizedEmail)) {
        throw new Error('Start a new support session for a different business or account.');
      }
      scopes.set(sessionId, { ownerId, businessId, accountEmail: normalizedEmail, touchedAt: now() });
    },

    async readBusinessContext(sessionId: string, rawInput: unknown) {
      const input = FinGageBusinessContextQuerySchema.parse(rawInput);
      const scope = await authorize(sessionId);
      if ('error' in scope) return scope;
      const database = dependencies.isDatabaseConfigured();
      const filePath = database ? undefined : await localPath(scope);
      const snapshot = database
        ? await dependencies.loadBusinessSnapshot(scope.ownerId, scope.businessId)
        : await dependencies.loadLocalSnapshot(filePath!);
      if (!snapshot) return { error: 'Saved business records are not available.' };
      const availability = input.entity === 'overview' || input.entity === 'inventoryCommitments'
        ? database
          ? await dependencies.loadAvailability(scope.ownerId, scope.businessId)
          : await dependencies.loadLocalAvailability(filePath!)
        : undefined;
      return {
        ...readFinGageBusinessRecords(snapshot, input, availability),
        source: database ? 'postgres' : 'local',
        retrievedAt: new Date(now()).toISOString(),
        ...(database && (input.entity === 'overview' || input.entity === 'inventoryMovements')
          ? { inventoryMovementHistoryWindow: 'Latest 200 saved movements only.' }
          : {}),
      };
    },

    async readAvailability(sessionId: string, query: string): Promise<AvailabilityResult | { error: string }> {
      const scope = await authorize(sessionId);
      if ('error' in scope) return scope;
      if (dependencies.isDatabaseConfigured()) {
        const { location } = await dependencies.loadAvailability(scope.ownerId, scope.businessId);
        return dependencies.readInventoryAvailability(scope.ownerId, scope.businessId, location?.id ?? '', query);
      }
      const filePath = await localPath(scope);
      const [snapshot, availability] = await Promise.all([
        dependencies.loadLocalSnapshot(filePath),
        dependencies.loadLocalAvailability(filePath),
      ]);
      return readFinGageAvailability(availability, snapshot.inventoryItems, availability.location?.id ?? '', query);
    },
  };
}
