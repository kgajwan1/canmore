import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { readFinGageAvailability } from './fingage-availability.js';

type Availability = IPCChannels['fingage:availabilityLoad']['res'];
type AvailabilityResult = IPCChannels['fingage:availabilityRead']['res'];
type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;
type BusinessScope = { ownerId: string; businessId: string };

interface SupportDependencies {
  resolveOwnerId: () => Promise<string>;
  resolveBusinessPath: (businessId: string) => Promise<BusinessScope & { filePath: string }>;
  isDatabaseConfigured: () => boolean;
  loadAvailability: (ownerId: string, businessId: string) => Promise<Availability>;
  readInventoryAvailability: (
    ownerId: string, businessId: string, locationId: string, query: string,
  ) => Promise<AvailabilityResult>;
  loadLocalSnapshot: (filePath: string) => Promise<BusinessSnapshot>;
  loadLocalAvailability: (filePath: string) => Promise<Availability>;
  now?: () => number;
}

export function createFinGageSupportService(dependencies: SupportDependencies) {
  const scopes = new Map<string, BusinessScope & { touchedAt: number }>();
  const now = dependencies.now ?? Date.now;

  return {
    async setContext(sessionId: string, businessId: string): Promise<void> {
      const { ownerId } = await dependencies.resolveBusinessPath(businessId);
      const existing = scopes.get(sessionId);
      if (existing && (existing.ownerId !== ownerId || existing.businessId !== businessId)) {
        throw new Error('Start a new support session for a different business or account.');
      }
      scopes.set(sessionId, { ownerId, businessId, touchedAt: now() });
    },

    async readAvailability(sessionId: string, query: string): Promise<AvailabilityResult | { error: string }> {
      const scope = scopes.get(sessionId);
      if (!scope || now() - scope.touchedAt > 12 * 60 * 60 * 1000) {
        return { error: 'Open FinGage Support again to refresh its business scope.' };
      }
      const currentOwnerId = await dependencies.resolveOwnerId();
      if (currentOwnerId !== scope.ownerId) {
        throw new Error('The support session is no longer authorized for this business.');
      }
      if (dependencies.isDatabaseConfigured()) {
        const { location } = await dependencies.loadAvailability(scope.ownerId, scope.businessId);
        if (!location) return { status: 'not-configured', location: null, matches: [] };
        return dependencies.readInventoryAvailability(scope.ownerId, scope.businessId, location.id, query);
      }
      const { filePath, ownerId, businessId } = await dependencies.resolveBusinessPath(scope.businessId);
      if (ownerId !== scope.ownerId || businessId !== scope.businessId) {
        throw new Error('The local FinGage business scope has changed.');
      }
      const [snapshot, availability] = await Promise.all([
        dependencies.loadLocalSnapshot(filePath),
        dependencies.loadLocalAvailability(filePath),
      ]);
      return readFinGageAvailability(availability, snapshot.inventoryItems, availability.location?.id ?? '', query);
    },
  };
}
