# FinGage Demo Guide

## What is saved

FinGage saves the current business profile, inventory, invoices, bills, payroll records, and tax deadlines locally for the active Rowboat user. Saving is local to the device and does not upload records to a financial institution or tax authority.

Wait for the FinGage screen to finish loading before demonstrating changes. If the red persistence warning appears, do not rely on new changes after restart.

## Backup and restore

Before a demo, quit Rowboat completely and copy the app's `userData/fingage-business` directory to a secure backup location. The directory contains a per-user JSON snapshot. Keep the directory intact; do not modify individual files while Rowboat is running.

To restore a backup, quit Rowboat completely, replace the current `userData/fingage-business` directory with the saved copy, then reopen Rowboat. The legacy `fingage-business.json` and `fingage-inventory.json` files are migration inputs only and should not be used as the primary backup after the snapshot has been created.

## Import and export

Import and export are not implemented. Buttons labeled **Export** clearly report that the operation is unavailable; they do not create a CSV or PDF. Use the backup procedure above to preserve demo state.

## Known limitations

- Data is stored only on the local device for the active Rowboat user; it is not synchronized between devices.
- Direct deposit, bank transfers, tax filing, automatic tax filing, and external submissions are unavailable.
- Financial reports are demo presentation data and must not be treated as audited statements.
- Tax figures and deadlines are organizational aids, not tax advice.
- Backups are manual until import/export and recovery tooling are implemented.

## Demo QA checklist

1. Start Rowboat and verify the FinGage loading notice changes to the local-demo notice.
2. Add an inventory SKU, invoice, and bill; confirm each appears in its ledger.
3. Restart Rowboat and verify the three changes remain.
4. Change the business profile, save it, restart, and verify the new name is shown in the side navigation.
5. Trigger a low-stock SKU and verify a reorder alert appears.
6. Select every Export action and verify it reports that export is unavailable rather than implying a file was downloaded.
7. Run the payroll demo and verify the confirmation states that no direct deposit or tax filing was submitted.
8. Verify no red persistence warning is displayed before beginning a stakeholder walkthrough.
