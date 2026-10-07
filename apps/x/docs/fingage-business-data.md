# FinGage Business Data

FinGage uses Azure PostgreSQL when `FINGAGE_DATABASE_URL` is configured for the Electron main process. Put the TLS connection string in `apps/main/.env` (copy [`.env.example`](../apps/main/.env.example) without committing credentials). The renderer and preload never receive the database URL or password.

The main process applies its migrations during the first database operation, then stores the current business snapshot in `fingage_business_snapshots`. Every record is keyed by the authenticated Rowboat owner ID and the default business ID. The snapshot includes the business profile and tax identity settings, displayed business totals, inventory items and low-stock actions, invoices, bills, employee payroll summaries, and tax deadlines.

Without `FINGAGE_DATABASE_URL`, FinGage continues using its local `userData/fingage-business` snapshot. This preserves offline development behavior. When PostgreSQL is enabled and has no snapshot yet, FinGage loads the local snapshot once and saves it to PostgreSQL on the next renderer persistence cycle.

## Backup and Restore

Azure PostgreSQL automated backups are the production recovery mechanism. A manual restore requires restoring the Azure server/database, not modifying app files. For local-only mode, quit FinGage before copying the active `userData/fingage-business` snapshot; restore it while FinGage is closed.

## Import and Export

The current UI exposes report export affordances, but import/export of business records is not implemented yet.

## Scope

Data is scoped to the active authenticated Rowboat user, with an isolated local scope while signed out. The first release uses one default business per user; multi-business selection and shared-account access controls remain future work.