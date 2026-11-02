import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventsClient, type EventsClient } from '@x/client';
import { FinGageSupportAvailabilityRequestSchema, FinGageSupportBusinessContextRequestSchema, FinGageBusinessContextQuerySchema, FinGageKnowledgeQuerySchema, FinGageSupportKnowledgeRequestSchema } from '@x/shared/dist/rowboat-host.js';
import { BuiltinTools } from '@x/core/dist/runtime/tools/catalog.js';
import type { ToolContext } from '@x/core/dist/runtime/tools/exec-tool.js';
import { InMemoryAbortRegistry } from '@x/core/dist/runtime/turns/abort-registry.js';
import { capabilityBroker } from './capabilities.js';
import { RPC_CHANNELS, type RpcHandlers } from './channels.js';
import { installFinGageSupportRelay } from './fingage-support-relay.js';
import { createRowboatServer, type RowboatServer } from './server.js';

const context = (sessionId: string | null): ToolContext => ({
  sessionId,
  runId: 'turn-1',
  toolCallId: 'tool-1',
  signal: new AbortController().signal,
  abortRegistry: new InMemoryAbortRegistry(),
  publish: async () => {},
  codePolicy: 'ask',
});

const stock = {
  status: 'matched',
  location: { id: 'location-1', name: 'Main warehouse' },
  matches: [{ id: 'item-1', name: 'A4 paper', sku: 'A4-1', onHand: 100, reserved: 5, committed: 10, available: 85 }],
};

describe('FinGage support tool across the server/desktop boundary', () => {
  let workDir: string;
  let server: RowboatServer;
  let desktop: EventsClient | undefined;
  const seen: unknown[] = [];

  beforeEach(async () => {
    seen.length = 0;
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fingage-support-relay-'));
    server = await createRowboatServer({
      workDir,
      handlers: Object.fromEntries(RPC_CHANNELS.map((channel) => [channel, async () => {
        throw new Error('unused');
      }])) as unknown as RpcHandlers,
      events: { subscribeTurnEvents: () => () => {}, subscribeSessionEvents: () => () => {} },
      resolveWorkspacePath: (relativePath) => path.join(workDir, relativePath),
      serverVersion: 'test',
      port: 0,
    });
    installFinGageSupportRelay(capabilityBroker());
  });

  afterEach(async () => {
    desktop?.close();
    desktop = undefined;
    await server?.close();
    await fs.rm(workDir, { recursive: true, force: true });
  });

  async function connectDesktop() {
    desktop = createEventsClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
      token: server.key,
      clientName: 'electron-main',
      capabilities: {
        'fingage-knowledge-context': async (payload) => {
          const { sessionId, ...input } = FinGageSupportKnowledgeRequestSchema.parse(payload);
          seen.push(payload);
          if (sessionId !== 'support-session') throw new Error('Support knowledge is not authorized for this session.');
          if (input.query === 'account changed') throw new Error('The connected Gmail account changed.');
          return {
            source: 'user-selected-knowledge', notice: 'Curated; potentially stale or incomplete.',
            retrievedAt: '2026-11-01T00:00:00Z', totalMatches: 1, nextOffset: null, hasMore: false, unavailableNotes: 0, requiresReview: false,
            records: [{ sourceRef: 'People/Alice.md', title: 'Alice', text: 'Reviewed relationship history', fileModifiedAt: '2026-10-01T00:00:00Z', textOffset: 0, nextTextOffset: null, totalTextChars: 29 }],
          };
        },
        'fingage-inventory-availability': async (payload) => {
          const { sessionId, query } = FinGageSupportAvailabilityRequestSchema.parse(payload);
          seen.push(payload);
          if (sessionId !== 'support-session') return { error: 'Open FinGage Support again to refresh its business scope.' };
          if (query === 'database failure') throw new Error('database unavailable');
          if (query === 'PPR-A4-001') return {
            status: 'matched', location: null,
            matches: [{ id: 'paper-1', name: 'Premium A4 Printer Paper', sku: query, onHand: 36, reserved: null, committed: null, available: null }],
          };
          return stock;
        },
        'fingage-business-context': async (payload) => {
          const { sessionId, ...input } = FinGageSupportBusinessContextRequestSchema.parse(payload);
          seen.push(payload);
          if (sessionId !== 'support-session') return { error: 'Open FinGage Support again to refresh its business scope.' };
          if (input.query === 'database failure') throw new Error('database unavailable');
          return {
            entity: input.entity, source: 'postgres', totalMatches: 1, hasMore: false, nextOffset: null,
            records: [{ id: 'paper-1', name: 'Premium A4 Printer Paper', sku: 'PPR-A4-001', inStock: 36 }],
          };
        },
      },
    });
    await vi.waitFor(() => expect(capabilityBroker().hasCapableClient('fingage-inventory-availability')).toBe(true));
  }

  it('relays bounded knowledge reads only through an authorized desktop and propagates account failures', async () => {
    const input = FinGageKnowledgeQuerySchema.parse({ query: 'Alice' });
    await expect(BuiltinTools.fingage_knowledge_context.execute(input, context('support-session'))).rejects.toThrow(/no client/);
    await expect(BuiltinTools.fingage_knowledge_context.execute(input, context(null))).resolves.toMatchObject({ error: expect.stringContaining('active FinGage support session') });
    await connectDesktop();
    await expect(BuiltinTools.fingage_knowledge_context.execute(input, context('support-session'))).resolves.toMatchObject({
      source: 'user-selected-knowledge', records: [{ sourceRef: 'People/Alice.md' }],
    });
    expect(seen[0]).toEqual({ sessionId: 'support-session', query: 'Alice', offset: 0, limit: 5, textOffset: 0 });
    await expect(BuiltinTools.fingage_knowledge_context.execute(input, context('other-business-session'))).rejects.toThrow(/not authorized/);
    await expect(BuiltinTools.fingage_knowledge_context.execute({ ...input, query: 'account changed' }, context('support-session'))).rejects.toThrow(/Gmail account changed/);
    await expect(server.hub.requestCapability('fingage-knowledge-context', { sessionId: 'support-session', businessId: 'other' })).rejects.toThrow();
  });

  it('executes the real inventory tool through the authenticated WebSocket and returns desktop stock', async () => {
    await connectDesktop();
    const result = await BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context('support-session'));
    expect(result).toEqual(stock);
    expect(seen).toEqual([{ sessionId: 'support-session', query: 'A4 paper' }]);
  });

  it('discovers A4 paper from business records and reads on-hand stock without a location', async () => {
    await connectDesktop();
    const input = BuiltinTools.fingage_business_context.inputSchema.parse({ entity: 'inventoryItems', query: 'A4 paper' });
    const products = await BuiltinTools.fingage_business_context.execute(input, context('support-session'));
    expect(products).toMatchObject({ source: 'postgres', records: [{ name: 'Premium A4 Printer Paper', sku: 'PPR-A4-001' }] });
    const result = await BuiltinTools.fingage_inventory_availability.execute({ query: 'PPR-A4-001' }, context('support-session'));
    expect(result).toMatchObject({ status: 'matched', location: null, matches: [{ onHand: 36, available: null }] });
    expect(seen[0]).toEqual({ sessionId: 'support-session', entity: 'inventoryItems', query: 'A4 paper', offset: 0, limit: 20 });
  });

  it('business context preserves scope and connection failures and rejects SQL', async () => {
    const input = FinGageBusinessContextQuerySchema.parse({ entity: 'invoices' });
    await expect(BuiltinTools.fingage_business_context.execute(input, context('support-session'))).rejects.toThrow(/no client/);
    await connectDesktop();
    await expect(BuiltinTools.fingage_business_context.execute(input, context('unknown-session')))
      .resolves.toEqual({ error: 'Open FinGage Support again to refresh its business scope.' });
    await expect(BuiltinTools.fingage_business_context.execute({ ...input, query: 'database failure' }, context('support-session')))
      .rejects.toThrow('database unavailable');
    await expect(server.hub.requestCapability('fingage-business-context', { sessionId: 'support-session', entity: 'invoices', sql: 'SELECT *' }))
      .rejects.toThrow();
    await expect(BuiltinTools.fingage_business_context.execute(input, context(null)))
      .resolves.toEqual({ error: 'Business records are available only in an active FinGage support session.' });
  });

  it('preserves missing scope and database failures instead of fabricating stock', async () => {
    await connectDesktop();
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context('unknown-session')))
      .resolves.toEqual({ error: 'Open FinGage Support again to refresh its business scope.' });
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'database failure' }, context('support-session')))
      .rejects.toThrow('database unavailable');
  });

  it('rejects a missing desktop connection and recovers when the desktop connects', async () => {
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context('support-session')))
      .rejects.toThrow(/no client/);
    await connectDesktop();
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context('support-session')))
      .resolves.toEqual(stock);
    desktop!.close();
    await vi.waitFor(() => expect(capabilityBroker().hasCapableClient('fingage-inventory-availability')).toBe(false));
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context('support-session')))
      .rejects.toThrow(/no client/);
  });

  it('does not relay an inventory request outside a support session', async () => {
    await connectDesktop();
    await expect(BuiltinTools.fingage_inventory_availability.execute({ query: 'A4 paper' }, context(null)))
      .resolves.toEqual({ error: 'Inventory availability is available only in an active FinGage support session.' });
    expect(seen).toEqual([]);
  });
});
