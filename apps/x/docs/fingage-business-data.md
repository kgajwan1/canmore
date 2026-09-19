# FinGage Business Data

FinGage stores its current business snapshot in Electron's per-user `userData` directory as `fingage-business.json`. The main process validates every snapshot received from the renderer and writes it atomically through a temporary file before replacing the prior snapshot.

The snapshot includes the displayed business totals, inventory items and low-stock actions, invoices, bills, employee payroll summaries, and tax deadlines. On first launch after this change, any existing `fingage-inventory.json` file is imported into the snapshot so inventory entries are retained.

## Backup and Restore

Quit FinGage before copying `fingage-business.json` to create a backup. To restore a backup, replace that file while FinGage is closed, then launch the application again. A malformed or incompatible file is rejected by the typed IPC response contract rather than being used by the renderer.

## Import and Export

The current UI exposes report export affordances, but import/export of business records is not implemented yet. Until a dedicated export format and restore flow are available, `fingage-business.json` is the supported backup mechanism.

## Scope

Data is currently scoped to the local Electron user-data directory. Per-business and authenticated-user scoping will be added before multi-business or shared-account workflows are enabled.