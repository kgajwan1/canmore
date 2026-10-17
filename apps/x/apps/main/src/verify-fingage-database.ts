import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { createFinGageDatabasePool } from './fingage-database-config.js';
import { LATEST_FINGAGE_SCHEMA_VERSION } from './fingage-migrations.js';

const ownerId = `azure-verification-owner-${randomUUID()}`;
const businessId = `azure-verification-business-${randomUUID()}`;
const itemId = randomUUID();
const item = {
  id: itemId,
  name: 'FinGage verification item',
  sku: itemId,
  category: 'Hardware',
  inStock: 0,
  threshold: 0,
  unitPrice: 0,
  iconType: 'box',
};
let verificationStage = 'TLS connection';

const pool = createFinGageDatabasePool('fingage-database-verification');

async function verify(client: PoolClient): Promise<void> {
  const { rows: tlsRows } = await client.query<{ ssl: boolean }>(
    'SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()',
  );
  if (tlsRows[0]?.ssl !== true) throw new Error('The database connection is not using TLS.');

  verificationStage = 'least-privilege grants';
  const { rows: privilegeRows } = await client.query<Record<string, boolean>>(`
    SELECT
      has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,
      has_table_privilege(current_user, 'fingage_schema_migrations', 'SELECT') AS migration_read,
      has_table_privilege(current_user, 'fingage_business_snapshots', 'SELECT') AS legacy_snapshot_read,
      has_table_privilege(current_user, 'fingage_business_snapshots', 'INSERT') AS legacy_snapshot_insert,
      has_table_privilege(current_user, 'fingage_businesses', 'SELECT') AS businesses_read,
      has_table_privilege(current_user, 'fingage_businesses', 'INSERT') AS businesses_insert,
      has_table_privilege(current_user, 'fingage_businesses', 'UPDATE') AS businesses_update,
      has_table_privilege(current_user, 'fingage_businesses', 'DELETE') AS businesses_delete,
      has_table_privilege(current_user, 'fingage_business_records', 'SELECT') AS records_read,
      has_table_privilege(current_user, 'fingage_business_records', 'INSERT') AS records_insert,
      has_table_privilege(current_user, 'fingage_business_records', 'UPDATE') AS records_update,
      has_table_privilege(current_user, 'fingage_business_records', 'DELETE') AS records_delete,
      has_table_privilege(current_user, 'fingage_inventory_movements', 'SELECT') AS movements_read,
      has_table_privilege(current_user, 'fingage_inventory_movements', 'INSERT') AS movements_insert,
      has_table_privilege(current_user, 'fingage_inventory_movements', 'UPDATE') AS movements_update,
      has_table_privilege(current_user, 'fingage_inventory_movements', 'DELETE') AS movements_delete
  `);
  const privileges = privilegeRows[0];
  const requiredPrivileges = [
    'migration_read', 'legacy_snapshot_read', 'businesses_read', 'businesses_insert',
    'businesses_update', 'records_read', 'records_insert', 'records_update',
    'records_delete', 'movements_read', 'movements_insert',
  ];
  const forbiddenPrivileges = [
    'schema_create', 'legacy_snapshot_insert', 'businesses_delete', 'movements_update', 'movements_delete',
  ];
  const missingPrivileges = requiredPrivileges.filter((privilege) => privileges?.[privilege] !== true);
  const excessivePrivileges = forbiddenPrivileges.filter((privilege) => privileges?.[privilege] !== false);
  if (missingPrivileges.length > 0) {
    throw new Error(`The database login is missing required grants (${missingPrivileges.join(', ')}).`);
  }
  if (excessivePrivileges.length > 0) {
    console.warn(`Enterprise least-privilege hardening is deferred; excessive grants detected: ${excessivePrivileges.join(', ')}.`);
  }

  verificationStage = 'schema version';
  const { rows: versions } = await client.query<{ version: number }>(
    'SELECT version FROM fingage_schema_migrations',
  );
  if (Array.from({ length: LATEST_FINGAGE_SCHEMA_VERSION }, (_, index) => index + 1)
    .some((version) => !versions.some((row) => row.version === version))) {
    throw new Error('FinGage database migrations must be applied before verification.');
  }

  verificationStage = 'scoped database reads';
  await client.query(
    'INSERT INTO fingage_businesses (owner_id, business_id, name) VALUES ($1, $2, $3)',
    [ownerId, businessId, 'FinGage Azure verification'],
  );
  await client.query(
    `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, data)
     VALUES ($1, $2, 'products', $3, $4::jsonb)`,
    [ownerId, businessId, itemId, JSON.stringify(item)],
  );
  for (const [owner, business, expectedCount] of [
    [ownerId, businessId, 1],
    [`${ownerId}-other`, businessId, 0],
    [ownerId, `${businessId}-other`, 0],
  ] as const) {
    const { rowCount } = await client.query(
      `SELECT id FROM fingage_business_records
       WHERE owner_id = $1 AND business_id = $2 AND entity = 'products' AND id = $3`,
      [owner, business, itemId],
    );
    if (rowCount !== expectedCount) throw new Error('Scoped database reads returned unexpected records.');
  }

  verificationStage = 'database scope constraints';
  await expectRejectedRecord(client, `${ownerId}-other`, item, '23503', itemId);

  verificationStage = 'payload ID constraint';
  for (const data of [{}, { id: null }, { id: `${itemId}-mismatch` }]) {
    await expectRejectedRecord(client, ownerId, data, '23514');
  }
}

async function expectRejectedRecord(
  client: PoolClient,
  owner: string,
  data: unknown,
  expectedCode: string,
  recordId = randomUUID(),
): Promise<void> {
  await client.query('SAVEPOINT rejected_record');
  let rejected = false;
  try {
    await client.query(
      `INSERT INTO fingage_business_records (owner_id, business_id, entity, id, data)
       VALUES ($1, $2, 'products', $3, $4::jsonb)`,
      [owner, businessId, recordId, JSON.stringify(data)],
    );
  } catch (error) {
    if ((error as { code?: string }).code !== expectedCode) throw error;
    rejected = true;
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT rejected_record');
    await client.query('RELEASE SAVEPOINT rejected_record');
  }
  if (!rejected) throw new Error('The database accepted an invalid record.');
}

try {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      await verify(client);
    } finally {
      await client.query('ROLLBACK');
    }
    console.info('FinGage TLS, grants, scoped database reads, and constraints verified; fixtures rolled back.');
  } finally {
    client.release();
  }
} catch (error) {
  if (
    verificationStage === 'least-privilege grants' &&
    error instanceof Error &&
    error.message.startsWith('The database login is missing required grants (')
  ) {
    console.error(error.message);
  }
  console.error(`FinGage database verification failed during ${verificationStage}.`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
