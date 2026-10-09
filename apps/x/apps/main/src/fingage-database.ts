import { Pool } from 'pg';
import { ipc } from '@x/shared';
import type { IPCChannels } from '@x/shared/dist/ipc.js';
import { applyFinGageInventoryMovement } from './fingage-inventory.js';

const DEFAULT_BUSINESS_ID = 'default';

let pool: Pool | undefined;
let migrationsApplied: Promise<void> | undefined;
let databaseWriteQueue = Promise.resolve();

type MovementCommand = IPCChannels['fingage:inventoryMovementCommit']['req'];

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

export async function loadFinGageBusinessSnapshot(ownerId: string): Promise<unknown | null> {
  await ensureMigrations();
  const { rows } = await getPool().query<{ snapshot: unknown }>(
    `SELECT snapshot
     FROM fingage_business_snapshots
     WHERE owner_id = $1 AND business_id = $2`,
    [ownerId, DEFAULT_BUSINESS_ID],
  );
  const snapshot = rows[0]?.snapshot;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return snapshot ?? null;

  const movementRows = await getPool().query<{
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
  }>(
    `SELECT id, item_id, item_name, sku, barcode, quantity_delta, action, reason,
            occurred_at, owner_id, business_id, actor_user_id
     FROM fingage_inventory_movements
     WHERE owner_id = $1 AND business_id = $2
     ORDER BY occurred_at DESC
     LIMIT 200`,
    [ownerId, DEFAULT_BUSINESS_ID],
  );
  const inventoryMovements = movementRows.rows.map((movement) => ({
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

export async function saveFinGageBusinessSnapshot(ownerId: string, snapshot: unknown): Promise<void> {
  await ensureMigrations();
  await serializeDatabaseWrite(async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const incoming = snapshot as Record<string, unknown>;
      const inventoryMovements = Array.isArray(incoming.inventoryMovements) ? incoming.inventoryMovements : [];
      for (const movement of inventoryMovements) {
        const parsedMovement = ipc.ipcSchemas['fingage:inventoryMovementCommit'].res.shape.movement.parse(movement);
        await client.query(
          `INSERT INTO fingage_inventory_movements
             (owner_id, business_id, id, item_id, item_name, sku, barcode, quantity_delta,
              action, reason, occurred_at, actor_user_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (owner_id, business_id, id) DO NOTHING`,
          [
            ownerId, DEFAULT_BUSINESS_ID, parsedMovement.id, parsedMovement.itemId,
            parsedMovement.itemName, parsedMovement.sku, parsedMovement.barcode,
            parsedMovement.quantityDelta, parsedMovement.action, parsedMovement.reason,
            parsedMovement.occurredAt, parsedMovement.actorUserId,
          ],
        );
      }
      const snapshotForStorage = { ...incoming };
      delete snapshotForStorage.inventoryMovements;
      await client.query(
        `INSERT INTO fingage_business_snapshots (owner_id, business_id, snapshot)
         VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (owner_id, business_id) DO UPDATE
         SET snapshot = EXCLUDED.snapshot, updated_at = now()`,
        [ownerId, DEFAULT_BUSINESS_ID, JSON.stringify(snapshotForStorage)],
      );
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
): Promise<IPCChannels['fingage:inventoryMovementCommit']['res']> {
  await ensureMigrations();
  return serializeDatabaseWrite(async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ snapshot: unknown }>(
        `SELECT snapshot
         FROM fingage_business_snapshots
         WHERE owner_id = $1 AND business_id = $2
         FOR UPDATE`,
        [ownerId, DEFAULT_BUSINESS_ID],
      );
      if (!rows[0]) throw new Error('FinGage business data is not saved yet. Retry the inventory action.');

      const snapshot = ipc.ipcSchemas['fingage:businessLoad'].res.shape.snapshot.parse(rows[0].snapshot);
      if (!snapshot) throw new Error('FinGage business data is not available.');
      const mutation = applyFinGageInventoryMovement(snapshot, command, ownerId, DEFAULT_BUSINESS_ID);
      const snapshotForStorage = { ...mutation.snapshot };
      delete snapshotForStorage.inventoryMovements;

      await client.query(
        `UPDATE fingage_business_snapshots
         SET snapshot = $3::jsonb, updated_at = now()
         WHERE owner_id = $1 AND business_id = $2`,
        [ownerId, DEFAULT_BUSINESS_ID, JSON.stringify(snapshotForStorage)],
      );
      const { movement } = mutation.result;
      await client.query(
        `INSERT INTO fingage_inventory_movements
           (owner_id, business_id, id, item_id, item_name, sku, barcode, quantity_delta,
            action, reason, occurred_at, actor_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          ownerId, DEFAULT_BUSINESS_ID, movement.id, movement.itemId, movement.itemName,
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
