import { Pool } from 'pg';

const MIGRATION_VERSION = 1;
const DEFAULT_BUSINESS_ID = 'default';

let pool: Pool | undefined;
let migrationsApplied: Promise<void> | undefined;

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

    const { rowCount } = await client.query(
      'SELECT 1 FROM fingage_schema_migrations WHERE version = $1',
      [MIGRATION_VERSION],
    );
    if (rowCount === 0) {
      await client.query(`
        CREATE TABLE fingage_business_snapshots (
          owner_id TEXT NOT NULL,
          business_id TEXT NOT NULL,
          snapshot JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (owner_id, business_id)
        )
      `);
      await client.query(
        'INSERT INTO fingage_schema_migrations (version) VALUES ($1)',
        [MIGRATION_VERSION],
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
  return rows[0]?.snapshot ?? null;
}

export async function saveFinGageBusinessSnapshot(ownerId: string, snapshot: unknown): Promise<void> {
  await ensureMigrations();
  await getPool().query(
    `INSERT INTO fingage_business_snapshots (owner_id, business_id, snapshot)
     VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (owner_id, business_id) DO UPDATE
     SET snapshot = EXCLUDED.snapshot, updated_at = now()`,
    [ownerId, DEFAULT_BUSINESS_ID, JSON.stringify(snapshot)],
  );
}

export async function closeFinGageDatabase(): Promise<void> {
  await pool?.end();
  pool = undefined;
  migrationsApplied = undefined;
}
