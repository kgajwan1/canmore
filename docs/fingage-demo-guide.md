# FinGage Demo Guide

## What is saved

Canmore (the FinGage UI) persists business profiles, inventory, movement history, restock requests, invoices, bills, payroll records, and tax deadlines. Use the business selector to create or switch between isolated businesses for the active Rowboat user. PostgreSQL and local records are scoped by owner and business; shared-account access is not implemented.

When the Electron main process has `FINGAGE_DATABASE_URL` configured, records use PostgreSQL; otherwise they use per-business local files under `userData/fingage-business`. A configured database failure is surfaced rather than silently switching to local files. See the [business-data guide](../apps/x/docs/fingage-business-data.md) for the storage contract, migrations, and recovery procedures.

Wait for FinGage to finish loading before demonstrating changes. Confirm that the status notice identifies the intended storage mode. If the red persistence warning appears, do not rely on new changes after restart.

## Backup and restore

### PostgreSQL mode

Azure automated backups are the recovery mechanism. Follow the [PostgreSQL restore procedure](../apps/x/docs/fingage-business-data.md#backup-and-restore) to validate a separate restored server before redirecting the app. Do not edit business tables directly during a demo; legacy snapshots are migration inputs, not the current record store.

### Local mode

Quit Rowboat completely and copy the `userData/fingage-business` directory to a secure backup location. To restore it, replace that directory while Rowboat is closed, then reopen the app. The legacy `fingage-business.json` and `fingage-inventory.json` files are migration inputs only.

## Import and export

Inventory, invoice, bill, payroll, and summary screens export the active business's saved data as CSV through the native save dialog. The typed main-process API also supports JSON and combined exports; these are not additional UI formats. Exports are data extracts, not backups, official tax forms, or audited financial statements. Import is not implemented; use the recovery procedures above for restore.

## Personal chat history walkthrough

Open Support and send a question. Expand **Chats** to see its title and last activity. Use **New chat** for a separate conversation, then select the earlier chat to continue it. Search titles, rename a chat with the pencil button, and verify deletion requires confirmation. Deletion is permanent and stops any running reply.

Restart the native app, reopen Support with the same business and Gmail account, and verify the selected conversation and other registered chats remain available. Switching businesses or Gmail accounts shows only that scope's chats. This is local personal history, not shared or synchronized history; see the [history storage contract](../FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#personal-chat-history) for retention and earlier-session limitations. After restart, previously shared knowledge notes require review and sharing again.

## Support knowledge walkthrough

Follow the [note-review steps](../apps/x/docs/fingage-business-data.md#support-knowledge) to share a specific note with Support. Ask for relationship history, then a reply grounded in a freshly read Gmail thread. Confirm the answer distinguishes curated notes from live mail, cites note references, and prepares an editable draft. Sending still requires separate per-message approval. Verify an unshared or changed note is not retrieved, and that an incomplete mailbox search is not described as a complete review. Do not send real messages as part of a demo without an intentional approval.

## Known limitations

- Businesses are isolated within the active Rowboat user; shared-account and cross-user business access are not implemented.
- Local-mode records remain device-local and are not synchronized between devices.
- Direct deposit, bank transfers, tax filing, automatic tax filing, and external submissions are unavailable.
- Financial reports are demo presentation data and must not be treated as audited statements.
- Tax figures and deadlines are organizational aids, not tax advice.
- Connector import/review and application-managed restore tooling are not implemented.

## Demo QA checklist

1. Start Rowboat and verify the FinGage loading notice changes to the expected PostgreSQL or local-storage notice.
2. Add an inventory SKU, invoice, and bill; confirm each appears in its ledger.
3. Restart Rowboat and verify the three changes remain.
4. Change the business profile, save it, restart, and verify the new name is shown in the side navigation.
5. Trigger a low-stock SKU and verify a reorder alert appears.
6. In PostgreSQL mode, verify the inventory footer states **Saved to PostgreSQL** and the platform-status card identifies PostgreSQL records.
7. Export inventory, invoices, bills, payroll, and summary data; verify each save dialog produces the expected CSV for the active business. Cancel a save and verify no download is claimed. Payroll export is not an official filing.
8. Create a second business, verify the records are isolated, switch back, and confirm the original records remain.
9. Run the payroll demo and verify the confirmation states that no direct deposit or tax filing was submitted.
10. Verify no red persistence warning is displayed before beginning a stakeholder walkthrough.
