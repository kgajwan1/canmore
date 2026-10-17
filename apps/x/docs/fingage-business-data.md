# FinGage Business Data

FinGage uses Azure Database for PostgreSQL Flexible Server when `FINGAGE_DATABASE_URL` is configured for the Electron main process. Put only the least-privilege runtime connection string in the ignored `apps/main/.env` (copy [`.env.example`](../apps/main/.env.example)); never commit credentials. TLS certificate verification is mandatory. The renderer and preload never receive the database URL or password.

Core data is stored in `fingage_businesses`, `fingage_business_records`, and `fingage_inventory_movements`. Record rows are keyed by owner, business, entity, and record ID; their validated JSONB payload and array position preserve the existing typed domain contract and stable screen ordering. Migrations 1–7 retain the old `fingage_business_snapshots` table solely as a legacy migration source, add composite owner/business foreign keys, and constrain records to Task 4A's core entities. Migration 7 also rejects collection payloads with missing, null, or mismatched record IDs, including on databases that already applied migration 6. Feature-specific entities remain outside this schema. The renderer uses schema-validated per-record create, update, and delete mutations; each batch is transactional and scoped by the authenticated owner and explicit business ID. Inventory quantity changes are restricted to the inventory-movement operation, which commits stock, low-stock state, audit history, and (when applicable) restock receipt together.

Migrations are a one-shot deployment operation, not an application-startup action. Build the main-process TypeScript, then run `npm run migrate:fingage` from `apps/x/apps/main` using a migration-only credential with DDL rights. The Electron app itself must use a separate least-privilege role. Do not place the migration credential in the app's `.env` or deploy it with the app. For a database named `fingage`, the post-migration runtime grants are:

```sql
CREATE ROLE fingage_app LOGIN;
GRANT CONNECT ON DATABASE fingage TO fingage_app;
GRANT USAGE ON SCHEMA public TO fingage_app;
GRANT SELECT ON fingage_schema_migrations, fingage_business_snapshots TO fingage_app;
GRANT SELECT, INSERT, UPDATE ON fingage_businesses TO fingage_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON fingage_business_records TO fingage_app;
GRANT SELECT, INSERT ON fingage_inventory_movements TO fingage_app;
```

Set the login password through the deployment secret workflow, not in SQL history or source control. Use the matching role in the app's `FINGAGE_DATABASE_URL`. Run `npm run verify:fingage-db` against an isolated test database using this runtime credential; it checks TLS, grants, schema versions, explicitly owner/business-scoped SQL reads, and database constraints. Missing required grants fail verification. Excess grants are reported as warnings and are deferred to enterprise hardening; never use a migration credential or database administrator login for the app. All fixtures and checks use one connection and transaction that is rolled back on success or failure; no business-delete permission or cleanup credential is needed. These database checks do not replace application-level authorization checks.

The business selector creates and activates isolated business IDs for the current Rowboat user. Both PostgreSQL records and local snapshot files are scoped by owner and business. The first business retains the `default` ID for compatibility. No shared-account or cross-user business access is implemented.

Saving a restock request records internal order details only; it does not contact the supplier or change stock. The user places the supplier order separately and records delivery in FinGage. Requests retain the original inventory-item details. Receiving an order increases the existing SKU's quantity; if that SKU is missing, the saved details create one inventory record with only the received quantity (not the old on-hand balance). Product creation/update, movement history, totals, and received status are committed atomically. Receiving the same order twice is rejected. Older orders without saved item details still require the original item to exist; they are not automatically reconstructed.

Inventory items include a barcode; legacy items without one use their SKU as the lookup code. Inventory movements are keyed by owner, business, and movement ID, and the database rejects zero-quantity movements and unsupported actions. Each stock change and its audit movement are committed in one transaction. Movement history captures the scanned code, signed quantity delta, action, reason, timestamp, owner, business, and acting user; the app does not expose edits or deletes for this audit history.

Without `FINGAGE_DATABASE_URL`, the app uses per-business files and a local business registry under `userData/fingage-business`. This preserves offline behavior. With PostgreSQL enabled, a legacy PostgreSQL snapshot is validated and migrated on first read; if neither normalized records nor a PostgreSQL snapshot exists, an available local business file seeds PostgreSQL when that business is next loaded. A configured PostgreSQL connection failure or unapplied migration is surfaced; the app does not silently fall back to local storage.

## Backup and Restore

For production, configure Azure Flexible Server automated backup retention to meet the service's recovery objectives and periodically confirm the configured retention in Azure. To exercise restore, use Azure point-in-time restore to create a separate server/database, apply the runtime role grants, point the isolated app/test process at that restore, run `npm run verify:fingage-db`, and compare a known business record before redirecting production traffic. Do not restore over the source server as part of a test. A production restore creates a new server; validate it first, then update the deployment secret and restart the app. This restore drill requires an Azure operator and must be recorded with the restore point and outcome.

For local-only mode, quit FinGage before copying the `userData/fingage-business` directory; restore it while FinGage is closed. CSV/JSON exports are not backups.

## Migration Rollout and Connection Failures

1. Take or confirm a recoverable Azure backup and apply migrations from a secured deployment environment using the migration credential.
2. Apply the table-level grants for the runtime role; deploy the least-privilege `FINGAGE_DATABASE_URL` and restart the app.
3. Run the isolated database verifier before releasing the app build. Do not use production as the verifier target.
4. For a connection failure, check Azure server availability, network/firewall access, TLS certificate validity, and secret rotation. Pool connection attempts time out after 10 seconds and queries after 30 seconds; errors are surfaced to the user without local fallback. After recovery or credential rotation, restart the app to establish fresh connections.
5. For rollback, stop app traffic, restore the pre-deployment backup to a separate server, validate it, and repoint the runtime secret. Do not manually delete migration rows or edit business files to reverse a PostgreSQL migration.

## Import and Export

The inventory, invoice, bill, payroll, and summary screens can export the active business's saved data as CSV using the native save dialog. The typed main-process export API also supports JSON and a combined business export. There is no import flow; use the database or local-data procedures above for restore.

## Scope

Task 4B covers only entities already present in Task 4A: profile, summary stats, products, inventory movements, low-stock actions, restock-order state, invoices, bills, employees/payroll summaries, and filing-deadline display records. Connector imports, inventory locations/reservations, procurement, insight history, and tax-specific records belong to their owning tasks.