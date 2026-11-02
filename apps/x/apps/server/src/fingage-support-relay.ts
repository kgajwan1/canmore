import { setFinGageAvailabilityReader, setFinGageBusinessContextReader, setFinGageKnowledgeReader } from '@x/core/dist/runtime/tools/catalog.js';
import type { CapabilityTransport } from './capabilities.js';

export function installFinGageSupportRelay(broker: CapabilityTransport): void {
  setFinGageKnowledgeReader((sessionId, input) => broker.request(
    'fingage-knowledge-context',
    { sessionId, ...input },
    { timeoutMs: 60_000 },
  ));
  // 2026-10-21: turns run in the child server, but business scope and database access remain in Electron.
  setFinGageAvailabilityReader((sessionId, query) => broker.request(
    'fingage-inventory-availability',
    { sessionId, query },
    { timeoutMs: 60_000 },
  ));
  setFinGageBusinessContextReader((sessionId, input) => broker.request(
    'fingage-business-context',
    { sessionId, ...input },
    { timeoutMs: 60_000 },
  ));
}
