# FinGage + Rowboat Integration Plan

## Product Direction

FinGage is the product users see. Rowboat is the Electron engine behind it.

Users should be able to manage business data, connect external services, ask for help, and receive predictive insights without leaving FinGage.

```text
FinGage renderer UI
        |
        v
Typed preload API
        |
        v
Rowboat Electron main process and core runtime
        |
        +-- chat and sessions
        +-- connectors and MCP
        +-- browser controller
        +-- background jobs
        +-- permissions
        +-- knowledge graph

FinGage domain and analytics data remains the source of truth for business records.
```

## Non-Negotiable Boundaries

- FinGage remains the primary navigation and visual shell.
- Rowboat capabilities are accessed through typed APIs and reusable panels.
- Do not embed the apps with an iframe or run a second Electron renderer.
- FinGage business data must become persistent before predictions are treated as reliable.
- Numeric forecasts come from an analytics layer; the LLM explains and enriches them.
- External connector data is supporting context until the user approves an import.
- Tax features begin as estimates, organization, and filing preparation, not autonomous tax advice or filing.
- Discord support must be verified against available Rowboat connectors; the current implementation may only provide a community/help link.

## Task Sequence

### 1. Lock Architecture and Boundaries

**Goal:** Confirm the host/runtime split before moving code.

**Deliverables:**

- FinGage host component contract
- [Integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md)
- List of Rowboat actions exposed to FinGage
- Decision on which Rowboat surfaces are drawers, dialogs, or full panels
- Data ownership and permission rules

**Acceptance criteria:**

- A written contract exists for support chat, integrations, browser, email, calendar, MCP, and background jobs.
- No feature requires FinGage to import Rowboat internals directly.

**Status:** Complete.

### 2. Move FinGage into the Electron Renderer

**Goal:** Run FinGage as the visible UI inside `apps/x` without creating a second renderer.

**Work:**

- Move the FinGage UI source into the renderer workspace.
- Preserve screens, modals, mock data, and styling during migration.
- Make the FinGage root component embeddable as the renderer's primary content.
- Keep Rowboat's Electron bootstrap, IPC, and main-process lifecycle intact.
- Remove or hide the old Rowboat home shell only after equivalent FinGage navigation exists.

**Acceptance criteria:**

- Electron opens directly to FinGage.
- FinGage navigation works without the standalone root Vite app.
- Existing Rowboat IPC and background runtime still initialize.
- Renderer typecheck, lint, and build pass.

**Depends on:** Task 1.

**Status:** Complete.

### 3. Define the Typed Rowboat Preload API

**Goal:** Give FinGage safe, stable access to Rowboat capabilities.

**Initial API areas:**

```ts
interface RowboatApi {
  support: {
    open(): Promise<void>
    send(message: string, context?: SupportContext): Promise<void>
  }
  integrations: {
    open(): Promise<void>
    openConnections(): Promise<void>
    openMcp(): Promise<void>
  }
  browser: {
    open(): Promise<void>
    close(): Promise<void>
  }
  sources: {
    openEmail(): Promise<void>
    openCalendar(): Promise<void>
  }
  analytics: {
    analyzeInventory(input: InventoryAnalysisInput): Promise<InventoryInsight>
  }
}
```

**Acceptance criteria:**

- API types live in shared/preload contracts rather than ad hoc renderer calls.
- Every operation has permission and error behavior defined.
- No secrets or raw privileged IPC methods are exposed to FinGage.

**Implementation subtasks:**

- 3.1 Define the shared host API, context schemas, and renderer event contract. Complete.
- 3.2 Expose the narrow preload facade and map browser visibility/state to Rowboat IPC. Complete.
- 3.3 Connect support, integrations, email, and calendar actions to FinGage-owned panels. Complete.
- 3.4 Add contract tests for input validation and unavailable capability behavior. Complete.

**Status:** Complete.

**Depends on:** Tasks 1 and 2.

### 4. Persist FinGage Business Data

**Goal:** Replace the current in-memory mock state with durable business records.

**Implementation progress:** FinGage now isolates data by active Rowboat user and business, supports business creation/selection, and exports saved inventory, invoices, bills, payroll, and summary data through the native save dialog. PostgreSQL migrations 4–5 move validated snapshot data into entity/record-keyed JSONB rows with stable ordering; the old snapshot table is retained as a one-time migration source, and inventory movements remain a dedicated immutable transactional ledger. The renderer still commits typed whole-business snapshots rather than granular record mutations. Dedicated relational schemas for all planned entity types, granular CRUD IPC integrated with each screen, production Azure migration/restore verification, and import remain outstanding; Task 4 is still in progress.

**Azure PostgreSQL workstream:**

- Use Azure Database for PostgreSQL – Flexible Server as the production business-record store.
- Define migrations for businesses, products, inventory locations and movements, restock orders and lines, customers, invoices, vendors, bills, employees, payroll summaries, tax periods, and tax payments.
- Scope every business record by `business_id` and enforce the active Rowboat user’s access in the main-process domain layer.
- Keep `FINGAGE_DATABASE_URL` in a local ignored environment file or the deployment secret store; it is available only to the Electron main process and never exposed through preload or renderer state.
- Replace snapshot reads and writes with validated domain operations through typed IPC. The local snapshot is a migration source only.
- Require TLS, use a least-privilege application database user, and document backup, restore, migration, and connection-failure behavior.

**Initial entities:**

- Business profile and tax identity
- Products and inventory locations
- Inventory movements
- Sales and invoices
- Purchases, expenses, and bills
- Vendors and suppliers
- Employees and payroll summaries
- Tax periods and payments

**Acceptance criteria:**

- Data survives application restart.
- Create, update, and delete operations have validation.
- Records are scoped to the active business/user.
- Existing FinGage screens read from the persistence layer rather than `INITIAL_*` constants.
- Azure PostgreSQL migrations run successfully and records are isolated by `business_id`.
- Import/export and backup behavior is documented.

**Depends on:** Task 2.

**Status:** In progress — not complete; the remaining acceptance criteria are listed above.

### 5. Expose Rowboat Integrations Inside FinGage

**Goal:** Let users connect and use external services without leaving FinGage.

**First surfaces:**

- Google/Gmail/Calendar/Drive
- Slack
- Microsoft/Outlook
- Fireflies
- MCP servers
- Other connectors already supported by Rowboat

**Work:**

- Reuse Rowboat connection and permission flows behind FinGage panels.
- Show connection state and last sync time in FinGage.
- Define which external data can be imported into business records.
- Add an Email supplier action that creates an editable Rowboat email draft with the supplier, SKU, item name, requested quantity, and purchase-order context.
- Keep unsupported providers clearly labeled instead of presenting fake integration controls.

**Acceptance criteria:**

- A user can connect and disconnect supported services from FinGage.
- OAuth and secrets remain handled by Rowboat's existing secure flows.
- Supplier emails remain editable and require explicit user send confirmation.
- Connector failures are visible and recoverable.

**Depends on:** Tasks 3 and 4.

### 6. Add the Contextual Support Assistant

**Goal:** Make Rowboat chat available through a FinGage support button.

**Work:**

- Add a persistent support button to the FinGage shell.
- Open the existing Rowboat session/chat runtime in a drawer or panel.
- Attach current screen, selected record, date range, and relevant metrics as context.
- Support approval flows for actions that change data or contact external services.
- Add a read-only voice inventory availability assistant using OpenAI's voice API. The first release answers for one configured inventory location; keep location explicit in the domain/API contract so multiple locations can be supported later.
- Let the model request availability only through a narrow, validated tool backed by the FinGage domain layer. The main process performs a business-scoped PostgreSQL read; database credentials and unrestricted query access are never exposed to the model or renderer.
- Calculate available quantity as on-hand quantity minus reserved or committed quantity. Include the configured location in the answer, and ask a clarifying question when the requested item cannot be resolved unambiguously.

**Acceptance criteria:**

- The assistant can answer questions about the current FinGage view.
- A user can ask by voice whether an item is available and receive a spoken answer based on current persisted inventory for the configured location.
- Availability uses on-hand quantity minus reserved or committed quantity; the reservation/commitment data used by the calculation is defined and tested.
- Voice availability is read-only, scoped to the active business, and limited to the configured location in the first release. The typed contract carries a location identifier to support future multi-location selection.
- Ambiguous item matches and unavailable database/service states are reported clearly rather than answered with a guessed quantity.
- Conversation state is handled by Rowboat sessions.
- The assistant cannot mutate business data without explicit approval.
- Errors and unavailable integrations produce useful user-facing states.

**Depends on:** Tasks 3 and 4.

### 7. Add the Browser Controller Surface

**Goal:** Make Rowboat's controlled browser available within the FinGage workflow.

**Work:**

- Open the existing Electron `WebContentsView` through the typed API.
- Present it as a panel or controlled utility surface within FinGage.
- Preserve authentication, tab state, bounds, and visibility behavior.
- Add a supplier-procurement flow that opens a supported supplier site, prepares a browser cart, and imports purchase context only after user confirmation.
- Optionally add OpenAI-powered voice entry that resolves an item, quantity, and action, then hands the request to the browser or email approval flow.
- Pass browser results to the support agent only with user-visible context.

**Acceptance criteria:**

- Browser open, close, navigation, back, forward, reload, and tab operations work.
- Browser state does not depend on an iframe.
- FinGage layout remains usable when the browser is open.
- Supplier cart preparation and checkout require a user-visible review; payment or order submission never occurs without explicit confirmation.
- Voice entry is optional and requires a visible confirmation of the resolved supplier, SKU, quantity, and action before any external operation.

**Depends on:** Task 3.

### 8. Build the Predictive Analytics Foundation

**Goal:** Generate reliable, explainable business insights from FinGage data.

**First insights:**

- Low-stock and stockout-date detection
- Sales velocity and most-sold items
- Reorder-point recommendations
- Seasonal demand signals
- Unusual sales or expense changes
- Invoice payment risk
- Cash-flow projections

**Work:**

- Define analytics inputs and output schemas.
- Start with deterministic calculations and transparent assumptions.
- Add confidence, evidence, time horizon, and model version to each insight.
- Store generated insights so users can review history.
- Let Rowboat explain insights and enrich them with Slack, email, calendar, and browser context.

**Acceptance criteria:**

- Every prediction has evidence and a calculation period.
- Forecasts are distinguishable from recorded facts.
- Users can dismiss, approve, or act on recommendations.
- Analytics can be tested with fixed fixtures and edge cases.

**Depends on:** Task 4.

### 9. Add Taxation Workflows Safely

**Goal:** Provide useful tax organization and estimates without overstating certainty.

**First capabilities:**

- Tax profile and jurisdiction settings
- Expense categorization
- Sales-tax tracking
- Estimated quarterly taxes
- Payroll tax summaries
- Filing deadlines
- Missing receipts and uncategorized transactions
- Accountant-ready exports

**Work:**

- Make jurisdiction and tax-year assumptions explicit.
- Separate recorded values, estimates, and external tax rules.
- Add review and approval before any filing or external submission.
- Evaluate a tax rules/provider integration before implementing filing.

**Acceptance criteria:**

- Tax calculations show inputs, assumptions, and effective dates.
- The UI clearly distinguishes estimates from official filings.
- No tax submission occurs without explicit confirmation.
- A user can export records for an accountant.

**Depends on:** Tasks 4 and 8.

### 10. Test, Package, and Document

**Goal:** Make the integrated product repeatable for development and release.

**Work:**

- Add unit tests for analytics and domain validation.
- Add renderer tests for support, integrations, and browser controls.
- Add IPC contract tests and permission tests.
- Run Electron development and packaging checks.
- Document local services, environment variables, migrations, and recovery.
- Keep the root standalone FinGage prototype only if it has a defined purpose; otherwise remove it after migration.

**Acceptance criteria:**

- Shared/core/preload/renderer builds pass.
- Focused tests and the relevant CI workflows pass.
- A fresh checkout can install and run the integrated app.
- The plan is updated with completed tasks and known gaps.

**Depends on:** Tasks 2 through 9.

## Decision Log

- **2026-08-29:** FinGage is the primary UI; Rowboat/Electron is the engine.
- **2026-08-29:** Integration should use the existing Electron renderer and typed preload APIs, not an iframe or second renderer.
- **2026-08-29:** FinGage business data is the source of truth; Rowboat connectors provide optional external context.
- **2026-08-29:** Predictive calculations belong in an analytics layer; the Rowboat agent explains and orchestrates.
- **2026-08-29:** Tax functionality begins with estimates, organization, and filing preparation.
- **2026-09-06:** FinGage runs as the Electron renderer’s primary UI; the root Vite prototype is not the normal application runtime.
- **2026-09-14:** FinGage reaches Rowboat capabilities only through a typed preload/IPC facade, never through direct imports of privileged runtime internals.
- **2026-09-19:** FinGage business data must persist across application restarts, with renderer input validation enforced by the main-process IPC contract.
- **2026-09-26:** Local snapshots are scoped to the active Rowboat user, with a separate local scope for signed-out/offline use.
- **2026-10-03:** Demo safety rails must state unavailable actions clearly; export, payment, direct-deposit, and tax-filing affordances must not imply an external operation occurred.
- **2026-10-04:** Restock orders affect inventory only when received; creating an order does not change on-hand quantity.
- **2026-10-06:** Azure Database for PostgreSQL Flexible Server is the production persistence target; the Electron main process alone receives `FINGAGE_DATABASE_URL`.
- **2026-10-06:** PostgreSQL business snapshots remain scoped to the active Rowboat user and default business; local snapshots remain the offline/development fallback.
- **2026-10-06:** Bulk supplier purchasing uses the controlled browser with an explicit user review before payment or order submission; no unofficial retailer-ordering APIs will be used.
- **2026-10-06:** Amazon Business API integration may support authorized programmatic purchasing; Costco and Walmart procurement use the controlled browser unless a supported buyer-side API is available.
- **2026-10-07:** Barcode scans identify inventory only. Every stock change requires an explicit receive, sell/remove, adjust, or transfer action and is retained as an immutable inventory movement.
- **2026-10-07:** Supplier email is an editable Rowboat draft requiring explicit user send confirmation; it belongs to Task 5.
- **2026-10-07:** Voice ordering is a non-P0 Task 7 enhancement and must require visible confirmation before creating an external request or browser action.
- **2026-10-09:** The initial voice inventory assistant answers availability for one configured location, with availability calculated as on-hand quantity minus reserved or committed quantity. Keep location explicit in the contract for later multi-location support; availability lookups are read-only.

## Task 4 PR Roadmap (PRs 1–5 Complete; Task 4 In Progress)

The five-PR handoff sequence below is complete. Follow-up work delivered multi-business selection and CSV/JSON export affordances, but the broader “Persist FinGage Business Data” task remains open for dedicated relational entity schemas, granular CRUD IPC integrated with the renderer, production Azure verification, and import support.

### PR 1 — Foundation Hardening (Complete)

**Goal:** lock down the durable persistence baseline without broadening into unrelated business records.

**Scope:**
- snapshot schema and validation
- save/load lifecycle
- active user/business scoping
- default fallback behavior for first-run state
- migration safety for legacy FinGage data

**Demo proof:** the business profile and basic persisted state survive an application restart.

**Out of scope:** inventory CRUD, invoice/bill persistence, payroll, or tax record work.

**Status:** Complete.

### PR 2 — Operating Ledger Persistence (Complete)

**Goal:** persist the business records a user sees in daily operations.

**Scope:**
- inventory items
- low-stock alerts and reorder actions
- invoices and bill records
- summary stats derived from persisted records

**Demo proof:** inventory, bills, and invoice screens remain stable after reload and do not reset to mock data.

**Status:** Complete.

### PR 3 — Payroll and Tax Persistence (Complete)

**Goal:** make the payroll and tax screens durable for actual customer demos.

**Scope:**
- employees
- payroll totals and pay data
- tax deadlines and filing windows
- payroll/tax summaries

**Demo proof:** payroll and tax views still reflect the saved business state after a restart.

**Status:** Complete.

### PR 4 — Demo Polish and Safety Rails

**Goal:** make the app safe to show to people and easy to operate without confusion.

**Status:** Complete. See the [demo guide](docs/fingage-demo-guide.md) for backup, restore, limitations, and QA steps.

**Scope:**
- empty-state and validation messaging
- backup/restore notes
- import/export documentation
- known limitations and QA checklist
- final product polish for demo flow

### PR 5 — Barcode Inventory Movements (Complete)

**Goal:** let retailers scan an item, explicitly select a stock action, and retain an auditable inventory history.

**Scope:**
- Add a barcode to each inventory item for scanner lookup.
- Add a barcode scan workflow that resolves a SKU before changing inventory.
- Require an explicit action: receive, sell/remove, adjust, or transfer.
- Support quantity entry: bulk quantities for receiving and a default quantity of one for sales/removals.
- Persist immutable inventory movements with the item, scanned barcode, signed quantity delta, action, reason, timestamp, and active user/business scope.
- Update on-hand inventory transactionally and preserve low-stock/reorder behavior.

**Safety rules:**
- A scan never changes inventory on its own.
- Confirm the action and quantity before committing a movement.
- Do not allow stock to go below zero without an explicit adjustment policy.

**Demo proof:** receive 24 units of a scanned SKU, sell one unit, restart the app, and verify both the on-hand quantity and movement history persist.

**Status:** Complete. PostgreSQL-backed movement persistence, reload, and oversell rejection were verified with an isolated test business; temporary validation records were removed. Automated regression tests verify quantity retention and prevent below-zero movements, and the user manually confirmed the Electron UI flow.

**Demo proof:** a stakeholder can walk through the app without obvious reset issues or broken business flows.

## Current Repository Notes

- The standalone prototype is at the root `src/` directory.
- The main Electron renderer is under `apps/x/apps/renderer`.
- Rowboat browser control is implemented in the Electron main process under `apps/x/apps/main/src/browser`.
- Existing chat and connector surfaces live in `apps/x/apps/renderer/src/components`.
- The root Vite config was renamed to `fingage.vite.config.ts` so Harbor Vitest does not auto-discover it.
