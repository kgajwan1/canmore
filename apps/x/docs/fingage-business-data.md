# FinGage Business Data

FinGage uses Azure Database for PostgreSQL when `FINGAGE_DATABASE_URL` is configured for the Electron main process. Put the TLS connection string in `apps/main/.env` (copy [`.env.example`](../apps/main/.env.example) without committing credentials). The renderer and preload never receive the database URL or password.

PostgreSQL migrations run in the main process. Migrations 4–5 store validated business records in `fingage_business_records`, keyed by owner, business, entity, and record ID, with array position retained for stable screen ordering; payloads are JSONB. `fingage_business_snapshots` is retained as a one-time migration source for existing installs and is not used for subsequent reads or writes. The renderer uses typed, schema-validated per-record create, update, and delete mutations; each batch is applied transactionally and scoped by the authenticated owner and explicit business ID. Inventory quantity changes are restricted to the inventory-movement operation, which commits stock, low-stock state, audit history, and (when applicable) restock receipt together. The main process owns local atomic-file mutations and PostgreSQL transactions. Entity-specific relational columns remain future work.

The business selector creates and activates isolated business IDs for the current Rowboat user. Both PostgreSQL records and local snapshot files are scoped by owner and business. The first business retains the `default` ID for compatibility. No shared-account or cross-user business access is implemented.

Inventory items include a barcode; legacy items without one use their SKU as the lookup code. PostgreSQL migration 2 creates `fingage_inventory_movements`, keyed by owner, business, and movement ID. Each stock change and its audit movement are committed in one transaction. Movement history captures the scanned code, signed quantity delta, action, reason, timestamp, owner, business, and acting user; the app does not expose edits or deletes for this audit history.

Without `FINGAGE_DATABASE_URL`, the app uses per-business files and a local business registry under `userData/fingage-business`. This preserves offline behavior. When PostgreSQL is enabled, an existing PostgreSQL snapshot is validated and migrated on first read; if neither normalized records nor a PostgreSQL snapshot exists, an available local business file seeds PostgreSQL when that business is next loaded. A PostgreSQL connection failure is surfaced rather than silently falling back to local storage.

## Backup and Restore

Azure PostgreSQL automated backups are the production recovery mechanism. A manual restore requires restoring the Azure server/database, not modifying app files. For local-only mode, quit FinGage before copying the `userData/fingage-business` directory; restore it while FinGage is closed. A PostgreSQL outage is surfaced in the app and does not silently fall back to a local copy.

## Import and Export

The inventory, invoice, bill, payroll, and summary screens can export the active business's saved data as CSV using the native save dialog. The typed main-process export API also supports JSON and a combined business export. There is no import flow; do not treat a downloaded CSV as a restorable backup. Use the database or local-data backup procedures above for restore.

## Scope

Records are scoped to the active authenticated Rowboat user and business; signed-out use has its own local scope. PostgreSQL migrations have not been verified against a production Azure server in this change. Dedicated relational entity tables, import workflows, and shared-account access are not implemented.