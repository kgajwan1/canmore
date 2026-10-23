import { Pool } from 'pg';

export function requireFinGageDatabaseUrl(): string {
  const value = process.env.FINGAGE_DATABASE_URL?.trim();
  if (!value) throw new Error('FINGAGE_DATABASE_URL is not configured.');

  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('FINGAGE_DATABASE_URL must use the PostgreSQL protocol.');
  }
  url.searchParams.set('sslmode', 'verify-full');
  return url.toString();
}

export function createFinGageDatabasePool(applicationName: string): Pool {
  const pool = new Pool({
    connectionString: requireFinGageDatabaseUrl(),
    ssl: { rejectUnauthorized: true },
    application_name: applicationName,
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  pool.on('error', (error: NodeJS.ErrnoException) => {
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{1,32}$/.test(error.code)
      ? error.code
      : 'UNKNOWN';
    console.warn(`[fingage] Idle database connection lost (${code}); the pool discarded it and can reconnect on the next database request.`);
  });
  return pool;
}
