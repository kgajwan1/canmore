import type { Pool } from 'pg';

export const LATEST_FINGAGE_SCHEMA_VERSION = 8;

export async function applyFinGageDatabaseMigrations(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(184625723, 1)');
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

    const { rowCount: scopingMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [6],
    );
    if (scopingMigration === 0) {
      await client.query(`
        ALTER TABLE fingage_business_snapshots
        ADD CONSTRAINT fingage_business_snapshots_business_fk
        FOREIGN KEY (owner_id, business_id)
        REFERENCES fingage_businesses (owner_id, business_id) ON DELETE CASCADE
      `);
      await client.query(`
        ALTER TABLE fingage_inventory_movements
        ADD CONSTRAINT fingage_inventory_movements_business_fk
        FOREIGN KEY (owner_id, business_id)
        REFERENCES fingage_businesses (owner_id, business_id) ON DELETE CASCADE
      `);
      await client.query(`
        ALTER TABLE fingage_business_records
        ADD CONSTRAINT fingage_business_records_core_entity_check
        CHECK (entity IN (
          'profile', 'stats', 'products', 'low_stock_actions', 'restock_orders',
          'invoices', 'bills', 'employees', 'tax_periods'
        ))
      `);
      await client.query(`
        ALTER TABLE fingage_business_records
        ADD CONSTRAINT fingage_business_records_payload_id_check
        CHECK (
          (entity IN ('profile', 'stats') AND id = entity)
          OR (entity NOT IN ('profile', 'stats') AND data->>'id' = id)
        )
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [6],
      );
    }

    const { rowCount: payloadIdMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [7],
    );
    if (payloadIdMigration === 0) {
      await client.query(`
        ALTER TABLE fingage_business_records
        DROP CONSTRAINT fingage_business_records_payload_id_check,
        ADD CONSTRAINT fingage_business_records_payload_id_check
        CHECK (
          (entity IN ('profile', 'stats') AND id = entity)
          OR (
            entity NOT IN ('profile', 'stats')
            AND data->>'id' IS NOT NULL
            AND data->>'id' = id
          )
        )
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1)',
        [7],
      );
    }

    const { rowCount: availabilityMigration } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [8],
    );
    if (availabilityMigration === 0) {
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_inventory_locations (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          id TEXT NOT NULL,
          name TEXT NOT NULL CHECK (length(trim(name)) > 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id, id),
          UNIQUE (owner_id, business_id),
          FOREIGN KEY (owner_id, business_id)
            REFERENCES fingage_businesses (owner_id, business_id) ON DELETE CASCADE
        )
      `);
      await client.query(`
        CREATE TABLE IF NOT EXISTS fingage_inventory_commitments (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          id TEXT NOT NULL,
          location_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          quantity INTEGER NOT NULL CHECK (quantity > 0),
          status TEXT NOT NULL CHECK (status IN ('reserved', 'committed')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id, id),
          FOREIGN KEY (owner_id, business_id)
            REFERENCES fingage_businesses (owner_id, business_id) ON DELETE CASCADE,
          FOREIGN KEY (owner_id, business_id, location_id)
            REFERENCES fingage_inventory_locations (owner_id, business_id, id) ON DELETE CASCADE
        )
      `);
      await client.query(`
        CREATE INDEX IF NOT EXISTS fingage_inventory_commitments_item_idx
        ON fingage_inventory_commitments (owner_id, business_id, location_id, item_id, status)
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1) ON CONFLICT DO NOTHING',
        [8],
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
