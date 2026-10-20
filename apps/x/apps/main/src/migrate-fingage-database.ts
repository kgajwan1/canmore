import 'dotenv/config';
import { applyFinGageDatabaseMigrations } from './fingage-migrations.js';
import { createFinGageDatabasePool } from './fingage-database-config.js';

const pool = createFinGageDatabasePool('fingage-migrations');

try {
  await applyFinGageDatabaseMigrations(pool);
  console.info('FinGage database migrations applied successfully.');
} catch (error) {
  console.error(
    'FinGage database migration failed:',
    error instanceof Error ? error.message : String(error),
  );
  console.error('No application data was intentionally removed.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
