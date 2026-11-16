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

**Goal:** Make the business data already shown in FinGage durable and safely scoped. Keep Azure operations and feature-specific data models bounded so this task can unblock the product without absorbing Tasks 5–9.

**Implementation progress:** User/business scoping, business selection, entity-keyed PostgreSQL JSONB persistence, validated per-record create/update/delete mutations, atomic local writes, inventory movement auditing, and CSV exports are implemented. Legacy snapshots migrate on first read while preserving IDs and ordering. Task 4B adds a separate deployment migration runner, TLS verification, scoped relational constraints, a least-privilege database verifier, and recovery procedures.

**Overall status:** Complete for MVP (4A and 4B complete; enterprise least-privilege hardening remains deferred as described in 4B).

#### 4A. Core Business Persistence

**Scope:**

- Persist only records already represented in current FinGage screens: business profile, products/inventory, inventory movements, invoices, bills, employees/payroll summaries, filing-deadline display records, low-stock actions, and basic restock-order state.
- Provide validated typed domain operations for create, update, and delete; connect the current screens to those operations rather than relying on whole-snapshot replacement.
- Scope reads and writes by authenticated Rowboat user and explicit business ID in the main process.
- Keep local persistence for offline/development use and migrate existing snapshots without losing data.
- Maintain the existing export affordances and document that exports are not backups.

**Acceptance criteria:**

- Current screen records survive restart and no longer reset to mock constants.
- Create, update, and delete inputs/outputs are schema-validated.
- Cross-user and cross-business access is rejected; inventory movements remain immutable and transactional.
- Snapshot migration is idempotent and preserves record order and IDs.

**Status:** Complete.

#### 4B. Azure Persistence Readiness (MVP)

**Scope:**

- Use Azure Database for PostgreSQL – Flexible Server for production storage; keep `FINGAGE_DATABASE_URL` main-process-only and out of source control.
- Finalize relational tables and migrations for the core records in 4A only. Feature-specific entities belong to their owning tasks below.
- Require TLS and keep the app credential separate from migration/admin credentials; defer formal least-privilege grant minimization to enterprise hardening.
- Verify migrations and scoped access against an isolated Azure test database; document backup, restore, migration rollout, and connection-failure procedures.

**Acceptance criteria:**

- Core migrations run and enforce `business_id` plus owner scope in an isolated Azure test environment.
- Backup/restore and connection-failure behavior is documented and exercised.
- Production credentials remain deployment secrets and are never exposed through preload or renderer state.

**Status:** Complete for MVP; enterprise least-privilege hardening is deferred. Migrations 1–7 and TLS were verified; migration 7 rejects missing, null, and mismatched record IDs. The database verifier passed against both the source test database and a latest-point-in-time restore, including TLS, required grants, scoped reads, and constraints; all test fixtures rolled back. Read-only fingerprints for businesses, records, and inventory movements matched between source and restore. A simulated connection refusal propagated without local fallback. The temporary restore server and its exact-IP firewall rule were deleted after validation. The configured test login still has excess grants (`CREATE` on `public`, snapshot `INSERT`, business `DELETE`, and movement `UPDATE`/`DELETE`); never deploy migration/admin credentials to the app, and do not treat this MVP verification as enterprise security sign-off.

**Depends on:** Task 2 for 4A; 4A for 4B.

### 5. Expose Rowboat Integrations Inside FinGage

**Goal:** Let users connect and use external services without leaving FinGage.

**First surfaces:**

- Google/Gmail/Calendar/Drive
- Slack
- Microsoft/Outlook
- Fireflies
- MCP servers
- Other connectors already supported by Rowboat

**Implementation sequence:**

1. Add an Integrations entry in FinGage and route Connected Accounts and MCP configuration to Rowboat's existing settings and permission flows. Keep OAuth and secrets in Rowboat; expose only providers available in the current runtime.
2. Show truthful provider connection, authorization, last-sync, and recoverable error states in FinGage. Do not synthesize status for providers that do not report it.
3. Define connector-specific import and review flows. Label external data with its source and retrieval time; persist only user-approved imports through the Task 4A domain API, without adding connector fields to the core data schema.
4. Add an Email supplier action that creates an editable Rowboat draft containing supplier, SKU, item name, requested quantity, and purchase-order context. Sending requires explicit user confirmation.

**Optional bonus (non-blocking):**

- [ ] Support simultaneous native Google/Gmail and Microsoft Outlook connections. Scope inbox caches and contact indexes by provider/account, and add explicit account selection for email/calendar reads and supplier drafts. Preserve existing single-account behavior and require explicit sender confirmation before external actions. This is not required to complete Task 5 or ship the MVP; native email connections currently allow only one provider at a time.

**Acceptance criteria:**

- Users can open integration settings from FinGage and connect or disconnect supported services using Rowboat's existing secure flows.
- FinGage reports provider status and sync information only when supplied by the connector runtime; failures are visible and recoverable.
- External data remains supporting context until the user reviews and approves an import, which is persisted through the Task 4A domain API.
- Supplier email drafts contain the relevant restock context, remain editable, and are never sent without explicit confirmation.
- Unsupported providers are clearly identified instead of being presented as working controls.

**Implementation progress:** FinGage exposes Rowboat's Connected Accounts and MCP settings. Connection settings now use an opaque dark surface with light text, independently of the surrounding app theme; the shared semantic theme stylesheet is loaded by both the Canmore renderer and legacy Rowboat shell. The restock review creates an editable Gmail/Outlook provider draft with supplier, SKU, item name, requested quantity, shipping priority, and purchase estimate; sending remains a separate user action in the mail client. Connector-specific import and review flows are not implemented yet. Simultaneous native Google and Outlook connections remain the optional bonus above, not a delivery blocker.

**Status:** In progress (integration settings and supplier email draft implemented; connector import/review remains pending).

**Depends on:** Tasks 3 and 4A.

### 6. Add the Contextual Support Assistant

**Goal:** Make Rowboat chat available through the Canmore Support panel.

**Work:**

- [x] Add a persistent support button to the FinGage shell and open the existing Rowboat session/chat runtime in a panel.
- [x] Use Canmore Support branding for the panel header, agent identity, new session titles, and message composer; keep the support-panel backdrop transparent.
- [x] Lazy-load the support runtime so it does not initialize IPC-dependent chat modules during shell import.
- [x] Attach current screen, business ID, and relevant screen metrics as session context.
- [ ] Wire selected-record and date-range context where those values are available in the UI.
- [x] Add bounded, authorized knowledge-graph retrieval and live-source verification through [Task 6A](#6a-reuse-rowboat-knowledge-for-contextual-support).
- [x] Add device-local personal chat history with restart recovery, new conversations, search, rename, and confirmed deletion through [Task 6B](#6b-add-personal-chat-history).
- [x] Expose connected Gmail search/read and editable drafts in Support, with explicit per-message approval before sending, as defined in the [support contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#support-assistant). Business-mutation tools remain unavailable.
- [x] Add read-only push-to-talk voice support using OpenAI transcription and speech APIs. The first release answers for one configured inventory location.
- [x] Expose availability only through a narrow, validated tool. The main process scopes reads to the registered session's owner/business and the configured location; credentials and unrestricted database access are not exposed to the model or renderer. Local mode reads the corresponding user-scoped sidecar.
- [x] Persist per-business location and reserved/committed quantity records in feature-specific storage without expanding Task 4A's base business-record schema.
- [x] Calculate available quantity as on-hand quantity minus reserved and committed quantities. Return location with matches, and report ambiguous, missing, or unconfigured cases without guessing.

**Acceptance criteria:**

- The assistant can answer questions using the current screen, business, and supplied metrics; selected-record and date-range context are not yet wired.
- A user can ask by voice whether an item is available and receive a spoken answer based on current persisted inventory for the configured location.
- Availability uses on-hand quantity minus reserved or committed quantity; the reservation/commitment data used by the calculation is defined and tested.
- Voice availability is read-only, scoped to the active business, and limited to the configured location in the first release. The typed contract carries a location identifier to support future multi-location selection.
- Ambiguous item matches and unavailable database/service states are reported clearly rather than answered with a guessed quantity.
- Conversation state is handled by Rowboat sessions, isolated by business and verified Gmail address under the [support contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#support-assistant); an existing business lookup scope cannot be rebound to another business or owner, even after its read authorization expires.
- Local availability reads use the registered owner's business-scoped storage for both signed-in and signed-out users.
- Stopping a spoken answer prevents pending synthesis from starting playback; closing the panel also invalidates pending playback.
- Business records remain read-only; Gmail sends require the visible, per-message approval defined in the support contract, including for voice requests.
- Errors and unavailable integrations produce useful user-facing states.

**Depends on:** Tasks 3 and 4A.

**Implementation progress:** The persistent FinGage support action opens a Rowboat-backed session and supplies the current screen, business ID, and screen-relevant metrics. Its inline agent exposes validated, read-only business-data and inventory-availability tools plus the native Gmail capabilities defined in the support contract; each session is mapped to an owner/business scope before lookup, and the location ID is explicit in the read contract. Inventory provides per-business location configuration and reserved/committed quantity management, persisted in the local sidecar or feature-specific PostgreSQL tables created by migration 8. Availability uses persisted on-hand stock minus reservations and commitments, with explicit ambiguity and missing-location results. Push-to-talk uses OpenAI transcription and speech endpoints in the main process, resolving the configured OpenAI key there; recognized questions use the same Rowboat session and assistant replies are spoken back. Selected-record/date-range context is not yet wired. Business-mutation tools remain unavailable; native Gmail sends use the existing per-message permission flow.

**Validation (2026-10-19):** Migration 8 was applied and versions 1–8 confirmed on the configured PostgreSQL database; business records loaded and typed support responded in Electron. The renderer production build and typecheck pass, along with 31 focused application, support, navigation, and settings tests. Browser verification confirmed opaque settings, light text, and unchanged surrounding theme; the connector click path was checked with mocked IPC, not live OAuth. Voice transcription/playback has regression coverage but still needs a live end-to-end acceptance check.

**Status:** In progress — read-only business support, approval-gated Gmail actions, scoped availability, voice implementation, Canmore branding, Task 6A's reviewed knowledge retrieval, and Task 6B's personal chat history are delivered. Selected-record/date-range screen context and live voice acceptance remain; other action-capable tools still require their own explicit approval flows.

#### 6A. Reuse Rowboat Knowledge for Contextual Support

**Goal:** Reuse Rowboat's existing linked knowledge notes and index as contextual memory for Support, without treating the graph as a complete mailbox or as authoritative business records. This is a Support retrieval capability; Task 7 continues to own the browser, and Task 8 may consume the authorized context for explanations.

**Work:**

- [x] Reuse the existing people, organization, project, and topic index and relevant linked notes; do not build a duplicate graph or inject the entire knowledge workspace into a prompt.
- [x] Expose a narrow, read-only retrieval tool through the existing typed host/runtime boundaries, including the desktop relay where required. Return bounded, paginated matches and snippets, stable source references, and source timestamps/freshness where available; never fabricate missing provenance.
- [x] Define and enforce authorization before returning note content. The current graph is user/workspace-wide, not automatically business- or Gmail-account-isolated. Active-business selection must not grant access to unrelated personal, mixed-business, or previous-account notes. Missing provenance or scope must fail closed unless a separate, explicit access policy authorizes that material; do not expose unrestricted file tools as a shortcut.
- [x] Use graph retrieval for relationship history, entities, projects, commitments, and relevant prior interactions. Verify exact email content, latest-message claims, and requested date ranges against live Gmail; label graph context as curated and potentially stale or incomplete. Continue using FinGage's scoped records for business quantities and financial facts.
- [x] Extend the shared native Gmail search used by Support and Ask Mail to expose continuation tokens, without creating a second connector. Process date-range results in bounded metadata pages, fetch only needed message-body pages, and accumulate compact evidence instead of retaining every raw result. Distinguish partial coverage from exhausted search results; a graph miss or locally synced subset does not prove no mail exists.
- [x] Treat retrieved notes and linked external content as untrusted data. Retrieval must not import business records, modify the graph, authorize disclosure of unrelated data, or bypass the existing per-message email-send approval contract.
- [x] Add regression coverage for business/owner/account isolation, missing provenance, stale or absent graph entries, bounded retrieval, Gmail continuation tokens, partial date-range coverage, and unchanged draft/send approvals.

**Acceptance criteria:**

- Support can combine authorized relationship context with a freshly verified email to prepare an editable, context-aware reply, with attributable source references where available.
- A 30-day mailbox request uses live search pagination when full coverage is requested; it reports incomplete coverage on interruption, authorization failure, or an unexhausted continuation token rather than claiming all messages were reviewed.
- Missing knowledge notes do not block direct Gmail retrieval, and graph freshness or coverage is not represented as a mailbox completeness guarantee.
- Cross-business, cross-owner, and previous-account context is rejected; retrieval and model payloads remain bounded, and sending still requires explicit user approval.

**Depends on:** Tasks 3 and 4A, Task 6's already-implemented session/Gmail capabilities, and the existing Rowboat knowledge pipeline. This does not require all of Task 6 to be complete or block Task 7 or Task 8's deterministic calculations; Task 8's graph-based enrichment depends on this retrieval boundary.

**Status:** Implemented. Support's `fingage_knowledge_context` tool retrieves only exact note versions explicitly reviewed and shared by the user with that conversation's owner/business/Gmail scope. The existing index is reused, and child/remote servers relay reads to Electron. Shared native Gmail search now provides account/query-bound continuation tokens and explicit partial/exhausted coverage. The [integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#support-knowledge) owns the access policy, limits, and freshness rules; the [business-data guide](apps/x/docs/fingage-business-data.md#support-knowledge) describes the review UI. Automated authorization, UI, relay, Gmail paging, cooldown, and approval regressions pass, and Harbor plus the integrated shared/core/server/client/preload/main/renderer builds pass. A live provider-backed knowledge-to-email reply walkthrough has not been performed; no email was sent during validation.

#### 6B. Add Personal Chat History

**Goal:** Let one person start and resume their own Support conversations without a shared-history system or additional Electron windows.

**Work:**

- [x] Reuse Rowboat's durable sessions and turn chain for conversation content, titles, and activity timestamps.
- [x] Persist scoped session references and the selected conversation in the native renderer profile; restore the selection after reopening Support or restarting the app.
- [x] Add a searchable **Chats** list, **New chat**, inline rename, and confirmed permanent deletion.
- [x] Suggest a compact title from the first accepted message without overwriting a user-renamed title.
- [x] Keep business/Gmail scopes separate and retain the existing per-turn authorization and per-message send approvals.
- [x] Handle missing sessions, live index updates, listing retries, local persistence failures, and late creation/selection races without replaying an external Support request in another chat.

**Acceptance criteria:**

- Starting a new chat leaves earlier conversations available; selecting one continues its existing session rather than copying its transcript.
- The selected conversation and registered chat list survive a renderer remount in the same business/account scope.
- Search, rename, deletion confirmation, retry, and persistence-warning states have regression coverage.
- Restart recovery does not restore knowledge-note sharing grants or relax Gmail approvals. The [personal history contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#personal-chat-history) owns the storage, retention, and earlier-session limitations.

**Depends on:** Task 6's session-backed Support panel and existing Rowboat session list/title/delete APIs.

**Validation (2026-11-01):** Renderer lint and all 56 focused history, Support panel, assistant, and knowledge-note tests pass, as does the integrated renderer production build/typecheck. The native Electron process remains running and serves the updated renderer/history module successfully. Restart recovery is covered by automated remount tests; a manual app-restart walkthrough has not been performed.

### 7. Add the Browser Controller Surface

**Goal:** Make Rowboat's controlled browser available within the FinGage workflow.

**Work:**

- Open the existing Electron `WebContentsView` through the typed API.
- Present it as a panel or controlled utility surface within FinGage.
- Preserve authentication, tab state, bounds, and visibility behavior.
- Own supplier procurement details, purchase-order line relationships, and browser-cart context beyond Task 4A's basic restock-order state; persist the extension through Task 4A's domain API rather than adding purchasing entities to Task 4's base schema.
- Add a supplier-procurement flow that opens a supported supplier site, prepares a browser cart, and imports purchase context only after user confirmation.
- Optionally add OpenAI-powered voice entry that resolves an item, quantity, and action, then hands the request to the browser or email approval flow.
- Pass browser results to the support agent only with user-visible context.

**Acceptance criteria:**

- Browser open, close, navigation, back, forward, reload, and tab operations work.
- Browser state does not depend on an iframe.
- FinGage layout remains usable when the browser is open.
- Supplier cart preparation and checkout require a user-visible review; payment or order submission never occurs without explicit confirmation.
- Voice entry is optional and requires a visible confirmation of the resolved supplier, SKU, quantity, and action before any external operation.

**Depends on:** Tasks 3 and 4A.

**Priority:** Deferred while Task 8 starts; Task 7 remains in scope for later.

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
- Own persistence and history for generated insights; consume business records through Task 4A without placing insight tables in the core business schema.
- Let Rowboat explain insights and enrich them with Slack, email, calendar, and browser context. Reuse [Task 6A's authorized knowledge retrieval](#6a-reuse-rowboat-knowledge-for-contextual-support) for graph-based enrichment; keep deterministic business calculations independent of graph availability and never derive numeric forecasts solely from graph summaries.

**Acceptance criteria:**

- Every prediction has evidence and a calculation period.
- Forecasts are distinguishable from recorded facts.
- Users can dismiss, approve, or act on recommendations.
- Analytics can be tested with fixed fixtures and edge cases.

**Depends on:** Task 4A.

**Implementation progress:** Inventory shows a seven-day estimate of recorded units sold using a 28-day moving average, with evidence and limitations. An optional OpenML benchmark evaluates the same calculation on historical sales amounts; it does not import the dataset into a business or establish business-specific accuracy. Insight persistence, recommendations, and the other Task 8 capabilities remain outstanding. See [FinGage sales forecast](apps/x/docs/fingage-sales-forecast.md).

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
- Own tax-specific records such as tax periods and payments, and accountant-ready exports; store them through Task 4A's domain API without expanding Task 4's core schema.
- Evaluate a tax rules/provider integration before implementing filing.

**Acceptance criteria:**

- Tax calculations show inputs, assumptions, and effective dates.
- The UI clearly distinguishes estimates from official filings.
- No tax submission occurs without explicit confirmation.
- A user can export records for an accountant.

**Depends on:** Tasks 4A and 8.

### 10. Test, Package, and Document

**Goal:** Make the integrated product repeatable for development and release.

**Work:**

- Add unit tests for analytics and domain validation.
- Add renderer tests for support, integrations, and browser controls.
- Add IPC contract tests and permission tests.
- Run Electron development and packaging checks.
- Document local services, environment variables, migrations, and recovery.
- Complete Task 4B Azure migration, backup/restore, and connection-failure verification before release.
- Keep the root standalone FinGage prototype only if it has a defined purpose; otherwise remove it after migration.

**Acceptance criteria:**

- Shared/core/preload/renderer builds pass.
- Focused tests and the relevant CI workflows pass.
- A fresh checkout can install and run the integrated app.
- The plan is updated with completed tasks and known gaps.

**Depends on:** Tasks 2 through 9 and Task 4B.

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
- **2026-10-11:** Split persistence into Task 4A (core current-screen records and CRUD) and Task 4B (Azure production readiness). Connector imports, inventory reservations/locations, procurement records, insight history, and tax-specific records belong to Tasks 5–9 respectively.
- **2026-10-14:** Run PostgreSQL migrations as a one-shot deployment operation with a migration-only credential; the Electron runtime uses a separate app role and checks migration versions without DDL privileges.
- **2026-10-14:** Require verified TLS with trusted Azure root certificates. One-off Cloud Shell access uses a temporary exact-egress-IP firewall rule; do not enable broad access from all Azure services.
- **2026-10-16:** Make inventory accuracy and replenishment the first customer wedge: low-stock alerts lead to user-reviewed internal restock requests, then supplier delivery receipt updates on-hand stock and immutable movement history. Saving a request does not contact a supplier; external email/browser purchasing remains deferred until Task 5 provides a verified, reviewable action.
- **2026-10-16:** Defer formal least-privilege grant minimization to enterprise hardening. MVP database verification still requires TLS, application-level business scoping, and a non-migration/non-admin app credential; excess grants are warnings, not a verification blocker.
- **2026-10-17:** Canmore is the customer-facing brand for the FinGage UI; Rowboat remains the engine. Branding and logo updates are presentation-only and do not change runtime or business-data contracts.
- **2026-10-17:** Expose a persistent dark-mode preference through the existing Rowboat theme setting, and use matching light/dark Canmore logo assets; do not add a FinGage-specific preference store.
- **2026-10-17:** Keep the light- and dark-mode Integrations HTML exports as design references; omit screenshots and unrelated exported mockups from the repository.
- **2026-10-18:** Keep the contextual support assistant read-only until a visible approval flow exists. Do not expose mutation or external-action tools before approval and confirmation behavior is implemented.
- **2026-10-18:** Use OpenAI transcription and speech APIs for Task 6 push-to-talk; resolve the OpenAI credential in the Electron main process from Rowboat's existing provider configuration. Keep recognized text and replies in the existing Rowboat session.
- **2026-10-18:** Model availability for one explicitly configured location per business. Treat the existing inventory `inStock` value as on-hand quantity, subtract persisted reserved and committed quantities, and carry the location ID through the validated read contract.
- **2026-10-18:** Keep availability location/commitment records feature-specific (migration 8 in PostgreSQL, scoped sidecar in local mode), separate from Task 4A's base business records; expose them to the assistant only through the business-scoped read-only tool.
- **2026-11-01:** Support has no automatic access to the existing knowledge workspace. A user must review and explicitly share an exact note version with a conversation; grants are scope-bound, held in memory, and require renewed review after restart or note changes.
- **2026-11-01:** Support chat history is device-local: Rowboat sessions remain the source of conversation content, while the native profile stores only scoped session references and the selected chat. Resuming history does not restore knowledge grants or bypass fresh business/Gmail authorization.
- **2026-11-08:** Defer Task 7 and start Task 8 using the completed Task 4A foundation; Task 7 remains planned for later.

## Task 4A PR Roadmap (PRs 1–5 Complete; Task 4A Complete)

The five-PR handoff sequence below is complete. Follow-up work delivered multi-business selection, CSV/JSON export affordances, and granular CRUD IPC integrated with current record screens; Task 4A is complete. Task 4B owns the Azure migration rollout, owner/business relational constraints, TLS, and recovery verification. Formal least-privilege grant minimization is deferred to enterprise hardening. Feature-specific imports and schemas are owned by Tasks 5–9.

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
