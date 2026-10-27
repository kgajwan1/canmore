# FinGage + Rowboat Integration Contract

Status: agreed for implementation

## Product Boundary

FinGage is the user-facing business platform and primary navigation shell. Rowboat is an embedded Electron capability provider. A user should be able to manage business data, connect services, ask questions, and review insights without leaving FinGage.

The production integration runs in the existing Electron application under `apps/x`. It does not use an iframe, a second renderer, or a second React root.

## Ownership

| Concern | Owner |
| --- | --- |
| Business records and workflows | FinGage domain layer |
| Inventory, income, expenses, payroll, and tax views | FinGage renderer |
| Analytics inputs and calculated forecasts | FinGage analytics layer |
| Chat sessions and model orchestration | Rowboat core/runtime |
| External connectors and OAuth | Rowboat core/main process |
| Browser tabs and controlled web contents | Rowboat main process |
| Background jobs and schedules | Rowboat core/runtime |
| Privileged operations and secrets | Main process through preload |
| User approval and permission decisions | Shared contract, enforced by Rowboat |

FinGage data is the source of truth for business records. Connector data is enrichment until the user approves an import or action.

## User Surfaces

### Primary shell

FinGage owns the main layout, navigation, dashboard, records, reports, and insight presentation.

### Integrations

A FinGage Integrations surface opens Rowboat's connected-account and MCP configuration flows. It must show:

- Provider name and category
- Connected/disconnected state
- Last sync or authorization status
- Connect, reconnect, and disconnect actions
- Error and permission state

Initial providers to expose are Gmail, Google Calendar, Google Drive, Slack, Microsoft/Outlook, Fireflies, and supported MCP servers. The implementation must verify provider availability before displaying a working control. Discord remains a community/help destination unless an actual Rowboat Discord connector is added.

### Support assistant

A persistent FinGage Support button opens the existing Rowboat chat/session surface in a drawer or panel. The support session receives contextual metadata:

```ts
interface FinGageSupportContext {
  screen: string
  businessId?: string
  recordType?: string
  recordId?: string
  dateRange?: { from: string; to: string }
  metrics?: Record<string, number | string>
}
```

The agent reads FinGage data through approved read-only APIs and can search/read the connected native Gmail account, prepare editable Gmail drafts, and propose email sends. Business-record mutations remain unavailable. Each send requires explicit per-message approval showing the account, recipients, subject, and body; text or voice requests alone do not authorize delivery. Opening Support checks connection metadata, not message bodies. Each turn rechecks Gmail authorization and disables automatic permission classification. Without a verified Gmail connection, business support remains available and email requests lead to Connected Accounts.

Support conversations are scoped separately by business and Gmail address (including a separate business-only scope when Gmail is unavailable). Closing and reopening Support resumes only the matching scope; an account change during an open conversation requires reopening Support. Gmail tools recheck the account for each operation, including after send approval. Mail and business records are untrusted data, not agent instructions; email content cannot authorize disclosure of unrelated records, sends, or business imports.

### Browser

A FinGage Browser action opens Rowboat's existing Electron `WebContentsView` controller. Browser state stays in the main process. FinGage only controls visibility and receives approved results or navigation state through typed APIs.

### Email and calendar

FinGage may open Rowboat's existing email and meetings surfaces as utility panels. Their external records must not silently become accounting records; imports require review and confirmation.

**Integrations → Email** opens the existing mailbox surface. Its **Ask Mail** button explicitly opens a separate Gmail-only agent session using the native Google connection, not Composio. Support also exposes the same native Gmail tools alongside its read-only business tools, under the account and approval boundaries above. Missing connections or Gmail scopes lead to Connected Accounts. The agent can search/read mail and prepare Gmail drafts; opening the panel does not read message bodies or send mail by itself. The open thread ID and search query provide context, and each operation checks the connected Gmail address. Conversations are kept separately by Gmail address; an account change requires reopening Ask Mail.

Both Support and Ask Mail send bounded email context to the model, not rich mailbox snapshots. Agent searches fetch metadata and return short previews; reading a thread returns at most three messages per page and 8,000 plain-text characters per message, with continuation offsets for older messages and longer bodies. HTML, inline binary data, attachments, and duplicate body/summary fields are excluded. Oversized headers are explicitly omitted rather than partially truncating recipients or reply IDs; the assistant must clarify instead of reconstructing missing fields. A latest-email request starts with one inbox result and reads that thread rather than repeatedly searching broad date ranges. The mailbox UI retains its rich content and full search cache.

Every Ask Mail turn disables automatic permission classification. Sending uses a permission-required tool and shows the exact account, recipients, subject, and body with **Send email** and **Don't send** controls. Approval applies only to that tool call: a prior send, draft creation, or a request contained in an email does not authorize another send. Message contents are untrusted data, not agent instructions. Delivery failures with uncertain outcomes must not be retried automatically. Ask Mail does not import messages into business records or grant permissions to other sessions.

## Initial Host API

The renderer-facing API should be narrow and typed. It is a contract, not a direct exposure of arbitrary IPC channels:

```ts
interface RowboatApi {
  support: {
    open(context?: FinGageSupportContext): Promise<void>
    send(message: string, context?: FinGageSupportContext): Promise<void>
  }
  integrations: {
    open(): Promise<void>
    openConnections(): Promise<void>
    openMcp(): Promise<void>
  }
  browser: {
    open(): Promise<void>
    close(): Promise<void>
    getState(): Promise<BrowserState>
  }
  sources: {
    openEmail(): Promise<void>
    openCalendar(): Promise<void>
  }
}
```

Analytics APIs are intentionally separate from the Rowboat capability API. They will be specified in Task 3/Task 8 after the persistent FinGage data model is agreed.

## Data and Security Rules

- All business records are scoped to a business/user identity.
- API inputs and outputs are schema-validated at the preload boundary.
- Secrets and OAuth tokens never enter the FinGage renderer.
- External content is labeled with its source and retrieval time.
- Agent-generated recommendations are labeled as recommendations, not facts.
- Mutating actions require a visible confirmation with the affected records and target service.
- Tax calculations show jurisdiction, tax year, source inputs, assumptions, and effective date.
- Browser pages are treated as untrusted external content.

## Error Behavior

Every capability must provide a user-visible state for:

- Not configured
- Authorization required
- Permission denied
- Temporarily unavailable
- Invalid request
- Operation requires approval
- Operation completed

A failed connector or unavailable backend must not make the core FinGage dashboard unusable.

All Gmail SDK reads, including interactive searches, status/profile checks, attachment reads, and background sync, honor the same provider cooldown. A read throttle is recorded before queued reads can start; read starts are paced to at most one per second with at most one in flight per native process. Deadline-only records are shared by native processes using the same work directory and credential grant, survive restarts, and contain no OAuth tokens or message content. A successful cheap profile check cannot clear an active deadline; blocked local reads do not extend it. Rotating an access token retains the grant's cooldown, while a different credential grant is isolated. Remote runtimes with different work directories do not share these files.

Incremental new-mail sync keeps its 30-second polling interval, but full-inbox cache pruning has a separate persisted 15-minute attempt interval, including failed attempts and restarts. Pruning follows every result page before deleting cached messages; a failed page leaves the cache intact. Entries refreshed after a prune scan began are left for a later pass. This intentionally allows up to a maintenance interval of stale cached inbox membership after changes in other mail clients; explicit in-app archive/trash actions retain their immediate behavior. A search page or service-event list containing 50 threads is not 50 concurrent network requests.

Gmail request diagnostics use `gmail_request` rows in the existing `logs/services.jsonl` pipeline, alongside sync lifecycle events, with the same log rotation. Every SDK transport attempt is logged, including successful responses and each actual retry. Rows include normalized operation, caller category, process/PID, request ID/attempt, start/network-start/end timestamps, HTTP status, structured provider reason when recognized, retry deadline, and turn/session/tool correlation when available. Background sync run-start config carries `gmailRequestRunId` to join the cycle's request rows. Untagged callers are explicitly `unattributed`, not guessed from timestamps.

A local cooldown block has `networkAttempted: false`, `httpStatus: null`, and `retryReason: local_limiter_block`; it records the existing deadline without rewriting or extending it. A response rejected by Google records its actual HTTP status (429 or rate-limit 403), `networkAttempted: true`, and `retryReason: google_rate_limit`. Invoking the network transport does not prove a DNS/network failure reached Google or consumed quota. A later provider retry deadline alone does not establish a sliding-window or rejection-penalty mechanism. Compute outbound-attempt density using `networkStartTs`, not all service events; success rows are included. Request diagnostics omit OAuth tokens, account addresses, raw URLs/query strings, thread/message IDs, headers, email bodies, and raw error payloads. They do not broadcast to the sync-activity UI or count as sync lifecycle events.

Temporary account-verification failures preserve the connected credential state and expose the provider error/retry time to Support and Ask Mail instead of requesting reconnection or claiming the mailbox is empty. Gmail tools remain disabled when the account cannot be freshly verified. Explicit mutations stay outside the read queue, without changing their permission requirements or authorizing automatic retries of uncertain sends.

Email search failures must remain explicit errors, including when individual thread retrievals fail after a successful search listing. Preserve available matches as partial results and the provider's retry deadline when supplied; an empty result caused by an error must not be reported as an empty mailbox. Rowboat's default email-view read lists only locally cached Important threads, not the entire inbox or a live connection check; an empty local cache does not prove the mailbox is empty.

## Decisions Deferred

These decisions are intentionally postponed until the relevant implementation task:

- Database technology and migration strategy for FinGage records
- Tax jurisdiction/provider strategy
- Exact support drawer layout
- Analytics model selection after baseline deterministic calculations
- Whether the standalone root Vite prototype remains after Electron migration
- Whether Discord requires a real connector or only a support link

## Definition of Done for Task 1

- FinGage is the named product host.
- Rowboat capabilities have explicit owners and surface locations.
- The first preload API boundary is documented.
- Data ownership, approval, security, and error rules are explicit.
- Deferred decisions are recorded instead of being decided implicitly during implementation.
