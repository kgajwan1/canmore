# FinGage Business Data

FinGage stores its current business snapshot in Electron's per-user `userData/fingage-business` directory. Each active Rowboat user receives a separate, hash-named snapshot for the default business; signed-out use uses an isolated local scope. The main process resolves that scope from Rowboat's client-facing OAuth state, validates every snapshot received from the renderer, and writes it atomically through a temporary file before replacing the prior snapshot.

The snapshot includes the business profile and tax identity settings, displayed business totals, inventory items and low-stock actions, invoices, bills, employee payroll summaries, and tax deadlines. On first launch after this change, the legacy `fingage-business.json` snapshot is atomically moved into the current active scope. Any existing `fingage-inventory.json` file is also imported so inventory entries are retained.

## Backup and Restore

Quit FinGage before copying the current scope's snapshot from `userData/fingage-business` to create a backup. To restore a backup, replace that scope's file while FinGage is closed, then launch the application again. A malformed or incompatible file is rejected by the typed IPC response contract rather than being used by the renderer.

## Import and Export

The current UI exposes report export affordances, but import/export of business records is not implemented yet. Until a dedicated export format and restore flow are available, `fingage-business.json` is the supported backup mechanism.

## Scope

Data is scoped to the active authenticated Rowboat user, with an isolated local scope while signed out. The first release uses one default business per user; multi-business selection and shared-account access controls remain future work.