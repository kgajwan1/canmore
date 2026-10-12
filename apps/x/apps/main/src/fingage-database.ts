import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { ipc } from '@x/shared';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { applyFinGageInventoryMovement } from './fingage-inventory.js';

const DEFAULT_BUSINESS_ID = 'default';

let pool: Pool | undefined;
let migrationsApplied: Promise<void> | undefined;
let databaseWriteQueue = Promise.resolve();

type MovementCommand = IPCChannels['fingage:inventoryMovementCommit']['req'];
type BusinessMutation = IPCChannels['fingage:businessMutate']['req']['mutations'][number];

function serializeDatabaseWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = databaseWriteQueue.then(operation);
  databaseWriteQueue = result.then(() => undefined, () => undefined);
  return result;
}

function databaseUrl(): string | undefined {
  const value = process.env.FINGAGE_DATABASE_URL?.trim();
  return value || undefined;
}

function requireDatabaseUrl(): string {
  const value = databaseUrl();
  if (!value) throw new Error('FINGAGE_DATABASE_URL is not configured.');

  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('FINGAGE_DATABASE_URL must use the PostgreSQL protocol.');
  }

  return value;
}

function getPool(): Pool {
  if (pool) return pool;

  pool = new Pool({
    connectionString: requireDatabaseUrl(),
    ssl: { rejectUnauthorized: true },
    application_name: 'fingage-desktop',
  });
  return pool;
}

async function applyMigrations(): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TABLE IF NOT EXISTS fingage_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const { rowCount: snapshotMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [1],
    );
    if (snapshotMigration === 0) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_business_snapshots (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          snapshot JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id)
        )
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [1],
      );
    }

    const { rowCount: movementMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [2],
    );
    if (movementMigration === 0) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_inventory_movements (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          item_name TEXT NOT NULL,
          sku TEXT NOT NULL,
          barcode TEXT NOT NULL,
          quantity_delta INTEGER NOT NULL CHECK (quantity_delta <> 0),
          action TEXT NOT NULL CHECK (action IN ('receive', 'sell', 'remove', 'adjust', 'transfer')),
          reason TEXT NOT NULL,
          occurred_at TIMESTAMPTZ NOT NULL,
          actor_user_id TEXT NOT NULL,
          PRIMARY KEY (owner_id, business_id, id)
        )
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS fingage_inventory_movements_history_idx
        ON fingage_inventory_movements (owner_id, business_id, occurred_at DESC)
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [2],
      );
    }

    const { rowCount: businessMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [3],
    );
    if (businessMigration === 0) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_businesses (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          name TEXT NOT NULL CHECK (length(trim(name)) > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id)
        )
      `);
      await client.query(`
        INSERT INTO fingage_businesses (owner_id, business_id, name)
        SELECT owner_id, business_id,
               COALESCE(NULLIF(snapshot #>> '{profile,businessName}', ''), 'My Business')
        FROM fingage_business_snapshots
        ON CONFLICT (owner_id, business_id) DO NOTHING
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [3],
      );
    }

    const { rowCount: recordsMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [4],
    );
    if (recordsMigration === 0) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_business_records (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          entity TEXT NOT NULL,
          id TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          data JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id, entity, id),
          FOREIGN KEY (owner_id, business_id)
            REFERENCES fingage_businesses (owner_id, business_id) ON DELETE CASCADE
        )
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [4],
      );
    }

    const { rowCount: orderingMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [5],
    );
    if (orderingMigration === 0) {
      await client.query(`
        ALTER TABLE fingage_business_records
        ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS fingage_business_records_order_idx
        ON fingage_business_records (owner_id, business_id, entity, position)
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [5],
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function ensureMigrations(): Promise<void> {
  migrationsApplied ??= applyMigrations();
  try {
    await migrationsApplied;
  } catch (error) {
    migrationsApplied = undefined;
    throw error;
  }
}

export function isFinGageDatabaseConfigured(): boolean {
  return Boolean(databaseUrl());
}

type BusinessSnapshot = NonNullable<IPCChannels['fingage:businessLoad']['res']['snapshot']>;

const recordCollections = [
  { snapshotKey: 'inventoryItems', entity: 'products' },
  { snapshotKey: 'lowStockActions', entity: 'low_stock_actions' },
  { snapshotKey: 'restockOrders', entity: 'restock_orders' },
  { snapshotKey: 'invoices', entity: 'invoices' },
  { snapshotKey: 'bills', entity: 'bills' },
  { snapshotKey: 'employees', entity: 'employees' },
  { snapshotKey: 'deadlines', entity: 'tax_periods' },
] as const;

async function replaceBusinessRecords(
  client: PoolClient,
  ownerId: string,
  businessId: string,
  snapshot: BusinessSnapshot,
): Promise<void> {
  const singletonRecords = [
    ['profile', snapshot.profile],
    ['stats', snapshot.stats],
  ] as const;
  for (const [entity, data] of singletonRecords) {
    if (data === undefined) continue;
    await client.query(
      `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (owner_id, business_id, entity, id) DO UPDATE
       SET data = EXCLUDED.data, updated_at = now()`,
      [ownerId, businessId, entity, entity, JSON.stringify(data)],
    );
  }

  for (const { snapshotKey, entity } of recordCollections) {
    const records = snapshot[snapshotKey] ?? [];
    const ids = records.map((record) => record.id);
    if (ids.length === 0) {
      await client.query(
        'DELETE FROM fingage_business_records WHERE owner_id = $1 AND business_id = $2 AND entity = $3',
        [ownerId, businessId, entity],
      );
      continue;
    }
    await client.query(
      `DELETE FROM fingage_business_records
       WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND NOT (id = ANY($4::text[]))`,
      [ownerId, businessId, entity, ids],
    );
    for (const [position, record] of records.entries()) {
      await client.query(
        `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, position, data)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (owner_id, business_id, entity, id) DO UPDATE
         SET position = EXCLUDED.position, data = EXCLUDED.data, updated_at = now()`,
        [ownerId, businessId, entity, record.id, position, JSON.stringify(record)],
      );
    }
  }
}

async function loadNormalizedBusinessSnapshot(
  client: PoolClient,
  ownerId: string,
  businessId: string,
): Promise<BusinessSnapshot | null> {
  const { rows } = await client.query<{ entity: string; id: string; data: unknown }>(
    `SELECT entity, id, data FROM fingage_business_records
     WHERE owner_id = $1 AND business_id = $2
     ORDER BY entity, position, id`,
    [ownerId, businessId],
  );
  if (rows.length === 0) return null;

  const snapshot: Record<string, unknown> = {
    inventoryItems: [],
    lowStockActions: [],
    restockOrders: [],
    invoices: [],
    bills: [],
    employees: [],
    deadlines: [],
  };
  for (const row of rows) {
    if (row.entity === 'profile' || row.entity === 'stats') {
      snapshot[row.entity] = row.data;
    } else {
      const collection = recordCollections.find((candidate) => candidate.entity === row.entity);
      if (collection) (snapshot[collection.snapshotKey] as unknown[]).push(row.data);
    }
  }
  if (!snapshot.stats) return null;
  return ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().parse(snapshot);
}

async function loadInventoryMovements(
  ownerId: string,
  businessId: string,
  client: Pool | PoolClient = getPool(),
): Promise<InventoryMovementRow[]> {
  const { rows } = await client.query<InventoryMovementRow>(
    `SELECT id, item_id, item_name, sku, barcode, quantity_delta, action, reason,
            occurred_at, owner_id, business_id, actor_user_id
     FROM fingage_inventory_movements
     WHERE owner_id = $1 AND business_id = $2
     ORDER BY occurred_at DESC
     LIMIT 200`,
    [ownerId, businessId],
  );
  return rows;
}

type InventoryMovementRow = {
  id: string;
  item_id: string;
  item_name: string;
  sku: string;
  barcode: string;
  quantity_delta: number;
  action: MovementCommand['action'];
  reason: string;
  occurred_at: Date;
  owner_id: string;
  business_id: string;
  actor_user_id: string;
};

export async function listFinGageBusinesses(ownerId: string): Promise<Array<{ id: string; name: string }>> {
  await ensureMigrations();
  await getPool().query(
    `INSERT INTO fingage_businesses (owner_id, business_id, name)
     VALUES ($1, $2, 'My Business')
     ON CONFLICT (owner_id, business_id) DO NOTHING`,
    [ownerId, DEFAULT_BUSINESS_ID],
  );
  const { rows } = await getPool().query<{ business_id: string; name: string }>(
    `SELECT business_id, name FROM fingage_businesses
     WHERE owner_id = $1 ORDER BY created_at, business_id`,
    [ownerId],
  );
  return rows.map(({ business_id, name }) => ({ id: business_id, name }));
}

export async function createFinGageBusiness(ownerId: string, name: string): Promise<{ id: string; name: string }> {
  await ensureMigrations();
  const business = { id: randomUUID(), name: name.trim() };
  await getPool().query(
    `INSERT INTO fingage_businesses (owner_id, business_id, name)
     VALUES ($1, $2, $3)`,
    [ownerId, business.id, business.name],
  );
  return business;
}

export async function loadFinGageBusinessSnapshot(
  ownerId: string,
  businessId = DEFAULT_BUSINESS_ID,
): Promise<unknown | null> {
  await ensureMigrations();
  let snapshot: BusinessSnapshot | null = null;
  const client = await getPool().connect();
  try {
    snapshot = await loadNormalizedBusinessSnapshot(client, ownerId, businessId);
  } finally {
    client.release();
  }

  if (!snapshot) {
    const { rows } = await getPool().query<{ snapshot: unknown }>(
      `SELECT snapshot FROM fingage_business_snapshots
       WHERE owner_id = $1 AND business_id = $2`,
      [ownerId, businessId],
    );
    if (!rows[0]) return null;
    const legacySnapshot = ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().parse(rows[0].snapshot);
    await saveFinGageBusinessSnapshot(ownerId, legacySnapshot, businessId);
    snapshot = legacySnapshot;
  }

  const movementRows = await loadInventoryMovements(ownerId, businessId);
  const inventoryMovements = movementRows.map((movement) => ({
    id: movement.id,
    itemId: movement.item_id,
    itemName: movement.item_name,
    sku: movement.sku,
    barcode: movement.barcode,
    quantityDelta: movement.quantity_delta,
    action: movement.action,
    reason: movement.reason,
    occurredAt: movement.occurred_at.toISOString(),
    ownerId: movement.owner_id,
    businessId: movement.business_id,
    actorUserId: movement.actor_user_id,
  }));
  return { ...snapshot, inventoryMovements };
}

export async function saveFinGageBusinessSnapshot(
  ownerId: string,
  snapshot: unknown,
  businessId = DEFAULT_BUSINESS_ID,
): Promise<void> {
  await ensureMigrations();
  const incoming = ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().parse(snapshot);
  await serializeDatabaseWrite(async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const businessName = incoming.profile?.businessName || 'My Business';
      await client.query(
        `INSERT INTO fingage_businesses (owner_id, business_id, name)
         VALUES ($1, $2, $3)
         ON CONFLICT (owner_id, business_id) DO UPDATE
         SET name = EXCLUDED.name, updated_at = now()`,
        [ownerId, businessId, businessName],
      );
      const inventoryMovements = incoming.inventoryMovements ?? [];
      for (const movement of inventoryMovements) {
        const parsedMovement = ipc.ipcSchemas['fingage:inventoryMovementCommit'].res.shape.movement.parse(movement);
        await client.query(
          `INSERT INTO fingage_inventory_movements
             (owner_id, business_id, id, item_id, item_name, sku, barcode, quantity_delta,
              action, reason, occurred_at, actor_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (owner_id, business_id, id) DO NOTHING`,
          [
            ownerId, businessId, parsedMovement.id, parsedMovement.itemId,
            parsedMovement.itemName, parsedMovement.sku, parsedMovement.barcode,
            parsedMovement.quantityDelta, parsedMovement.action, parsedMovement.reason,
            parsedMovement.occurredAt, parsedMovement.actorUserId,
          ],
        );
      }
      await replaceBusinessRecords(client, ownerId, businessId, incoming);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function mutateFinGageBusinessRecords(
  ownerId: string,
  businessId: string,
  mutations: BusinessMutation[],
): Promise<void> {
  await ensureMigrations();
  const validated = ipc.ipcSchemas['fingage:businessMutate'].req.shape.mutations.parse(mutations);
  await serializeDatabaseWrite(async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const { rowCount: businessExists } = await client.query(
        `SELECT 1 FROM fingage_businesses
         WHERE owner_id = $1 AND business_id = $2
         FOR UPDATE`,
        [ownerId, businessId],
      );
      if (businessExists === 0) throw new Error('The selected business is not available for this account.');

      for (const mutation of validated) {
        if (mutation.entity === 'profile' || mutation.entity === 'stats') {
          const entity = mutation.entity;
          const data = JSON.stringify(mutation.record);
          if (mutation.action === 'create') {
            await client.query(
              `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, data)
               VALUES ($1, $2, $3, $3, $4::jsonb)`,
              [ownerId, businessId, entity, data],
            );
          } else {
            const { rowCount } = await client.query(
              `UPDATE fingage_business_records SET data = $4::jsonb, updated_at = now()
               WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND id = $3`,
              [ownerId, businessId, entity, data],
            );
            if (rowCount === 0) throw new Error(`FinGage ${entity} does not exist.`);
          }
          if (entity === 'profile') {
            await client.query(
              `UPDATE fingage_businesses SET name = $3, updated_at = now()
               WHERE owner_id = $1 AND business_id = $2`,
              [ownerId, businessId, mutation.record.businessName],
            );
          }
          continue;
        }

        const collection = recordCollections.find(({ snapshotKey }) => snapshotKey === mutation.entity);
        if (!collection) throw new Error(`Unsupported FinGage entity: ${mutation.entity}.`);
        if (mutation.action === 'create') {
          await client.query(
            `UPDATE fingage_business_records SET position = position + 1
             WHERE owner_id = $1 AND business_id = $2 AND entity = $3`,
            [ownerId, businessId, collection.entity],
          );
          await client.query(
            `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, position, data)
             VALUES ($1, $2, $3, $4, 0, $5::jsonb)`,
            [ownerId, businessId, collection.entity, mutation.record.id, JSON.stringify(mutation.record)],
          );
        } else if (mutation.action === 'update') {
          if (mutation.entity === 'inventoryItems') {
            const { rows } = await client.query<{ data: unknown }>(
              `SELECT data FROM fingage_business_records
               WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND id = $4
               FOR UPDATE`,
              [ownerId, businessId, collection.entity, mutation.record.id],
            );
            if (!rows[0]) throw new Error(`FinGage inventoryItems record ${mutation.record.id} does not exist.`);
            const currentItem = ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.unwrap().shape.inventoryItems.element.parse(rows[0].data);
            if (currentItem.inStock !== mutation.record.inStock) {
              throw new Error('Inventory quantity changes must be recorded as inventory movements.');
            }
          }
          const { rowCount } = await client.query(
            `UPDATE fingage_business_records SET data = $5::jsonb, updated_at = now()
             WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND id = $4`,
            [ownerId, businessId, collection.entity, mutation.record.id, JSON.stringify(mutation.record)],
          );
          if (rowCount === 0) throw new Error(`FinGage ${mutation.entity} record ${mutation.record.id} does not exist.`);
        } else {
          const { rowCount } = await client.query(
            `DELETE FROM fingage_business_records
             WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND id = $4`,
            [ownerId, businessId, collection.entity, mutation.id],
          );
          if (rowCount === 0) throw new Error(`FinGage ${mutation.entity} record ${mutation.id} does not exist.`);
        }
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function commitFinGageInventoryMovement(
  ownerId: string,
  command: MovementCommand,
  businessId = DEFAULT_BUSINESS_ID,
): Promise<IPCChannels['fingage:inventoryMovementCommit']['res']> {
  await ensureMigrations();
  return serializeDatabaseWrite(async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const { rowCount } = await client.query(
        `SELECT 1 FROM fingage_businesses
         WHERE owner_id = $1 AND business_id = $2
         FOR UPDATE`,
        [ownerId, businessId],
      );
      if (rowCount === 0) throw new Error('FinGage business data is not saved yet. Retry the inventory action.');

      const snapshot = await loadNormalizedBusinessSnapshot(client, ownerId, businessId);
      if (!snapshot) throw new Error('FinGage business data is not available.');
      const mutation = applyFinGageInventoryMovement(snapshot, command, ownerId, businessId);
      const { rowCount: updatedItemCount } = await client.query(
        `UPDATE fingage_business_records SET data = $4::jsonb, updated_at = now()
         WHERE owner_id = $1 AND business_id = $2 AND entity = 'products' AND id = $3`,
        [ownerId, businessId, mutation.result.item.id, JSON.stringify(mutation.result.item)],
      );
      if (updatedItemCount === 0) throw new Error('The inventory item no longer exists.');

      const previousAlerts = new Map(snapshot.lowStockActions.map((alert) => [alert.id, alert]));
      const updatedAlerts = new Map(mutation.result.lowStockActions.map((alert) => [alert.id, alert]));
      for (const alert of snapshot.lowStockActions) {
        if (!updatedAlerts.has(alert.id)) {
          await client.query(
            `DELETE FROM fingage_business_records
             WHERE owner_id = $1 AND business_id = $2 AND entity = 'low_stock_actions' AND id = $3`,
            [ownerId, businessId, alert.id],
          );
        }
      }
      for (const [position, alert] of mutation.result.lowStockActions.entries()) {
        if (previousAlerts.has(alert.id)) {
          await client.query(
            `UPDATE fingage_business_records SET position = $4, data = $5::jsonb, updated_at = now()
             WHERE owner_id = $1 AND business_id = $2 AND entity = 'low_stock_actions' AND id = $3`,
            [ownerId, businessId, alert.id, position, JSON.stringify(alert)],
          );
        } else {
          await client.query(
            `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, position, data)
             VALUES ($1, $2, 'low_stock_actions', $3, $4, $5::jsonb)`,
            [ownerId, businessId, alert.id, position, JSON.stringify(alert)],
          );
        }
      }
      const { rowCount: updatedStatsCount } = await client.query(
        `UPDATE fingage_business_records SET data = $4::jsonb, updated_at = now()
         WHERE owner_id = $1 AND business_id = $2 AND entity = $3 AND id = $3`,
        [ownerId, businessId, 'stats', JSON.stringify(mutation.snapshot.stats)],
      );
      if (updatedStatsCount === 0) throw new Error('FinGage business statistics are unavailable.');
      if (command.restockOrderId) {
        const receivedOrder = mutation.snapshot.restockOrders?.find((order) => order.id === command.restockOrderId);
        const { rowCount } = await client.query(
          `UPDATE fingage_business_records SET data = $4::jsonb, updated_at = now()
           WHERE owner_id = $1 AND business_id = $2 AND entity = 'restock_orders' AND id = $3`,
          [ownerId, businessId, command.restockOrderId, JSON.stringify(receivedOrder)],
        );
        if (rowCount === 0 || !receivedOrder) throw new Error('The restock order no longer exists.');
      }
      const { movement } = mutation.result;
      await client.query(
        `INSERT INTO fingage_inventory_movements
           (owner_id, business_id, id, item_id, item_name, sku, barcode, quantity_delta,
            action, reason, occurred_at, actor_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          ownerId, businessId, movement.id, movement.itemId, movement.itemName,
          movement.sku, movement.barcode, movement.quantityDelta, movement.action,
          movement.reason, movement.occurredAt, movement.actorUserId,
        ],
      );
      await client.query('COMMIT');
      return mutation.result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}

export async function closeFinGageDatabase(): Promise<void> {
  await pool?.end();
  pool = undefined;
  migrationsApplied = undefined;
}
