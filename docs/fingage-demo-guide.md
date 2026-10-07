# FinGage Demo Guide

## What is saved

FinGage persists the current business profile, inventory, invoices, bills, payroll records, and tax deadlines for the active Rowboat user. When the Electron main process has `FINGAGE_DATABASE_URL` configured, records are stored in the configured PostgreSQL database; otherwise FinGage uses a local per-user snapshot in `userData/fingage-business`.

Wait for FinGage to finish loading before demonstrating changes. Confirm that the status notice identifies the intended storage mode. If the red persistence warning appears, do not rely on new changes after restart.

## Backup and restore

### PostgreSQL mode

Azure Database for PostgreSQL automated backups are the recovery mechanism. Use the Azure Portal to restore a point in time to a new server, verify the restored data, then update `FINGAGE_DATABASE_URL` only after the restored server is ready. Do not alter the `fingage_business_snapshots` table directly during a demo.

### Local mode

Quit Rowboat completely and copy the `userData/fingage-business` directory to a secure backup location. To restore it, replace that directory while Rowboat is closed, then reopen the app. The legacy `fingage-business.json` and `fingage-inventory.json` files are migration inputs only.

## Import and export

Import and export are not implemented. Buttons labeled **Export** clearly report that the operation is unavailable; they do not create a CSV or PDF. Use Azure PostgreSQL recovery in PostgreSQL mode or the local backup procedure in local mode.

## Known limitations

- PostgreSQL records are scoped to the active Rowboat user and default business; multi-business selection and shared-account access are not implemented.
- Local-mode records remain device-local and are not synchronized between devices.
- Direct deposit, bank transfers, tax filing, automatic tax filing, and external submissions are unavailable.
- Financial reports are demo presentation data and must not be treated as audited statements.
- Tax figures and deadlines are organizational aids, not tax advice.
- Dedicated import/export and application-managed restore tooling are not implemented.

## Demo QA checklist

1. Start Rowboat and verify the FinGage loading notice changes to the expected PostgreSQL or local-storage notice.
2. Add an inventory SKU, invoice, and bill; confirm each appears in its ledger.
3. Restart Rowboat and verify the three changes remain.
4. Change the business profile, save it, restart, and verify the new name is shown in the side navigation.
5. Trigger a low-stock SKU and verify a reorder alert appears.
6. In PostgreSQL mode, verify the inventory footer states **Saved to PostgreSQL** and the platform-status card identifies PostgreSQL records.
7. Select every Export action and verify it reports that export is unavailable rather than implying a file was downloaded.
8. Run the payroll demo and verify the confirmation states that no direct deposit or tax filing was submitted.
9. Verify no red persistence warning is displayed before beginning a stakeholder walkthrough.
