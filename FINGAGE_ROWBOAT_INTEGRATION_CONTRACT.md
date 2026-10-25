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

The agent may read FinGage data through approved APIs. It may not modify records, send messages, or trigger external actions without an explicit user approval step.

### Browser

A FinGage Browser action opens Rowboat's existing Electron `WebContentsView` controller. Browser state stays in the main process. FinGage only controls visibility and receives approved results or navigation state through typed APIs.

### Email and calendar

FinGage may open Rowboat's existing email and meetings surfaces as utility panels. Their external records must not silently become accounting records; imports require review and confirmation.

**Integrations → Email** opens the existing mailbox surface. Its **Ask Mail** button explicitly opens a separate Gmail-only agent session using the native Google connection, not Composio or the read-only business-support session. Missing connections or Gmail scopes lead to Connected Accounts. The agent can search/read mail and prepare Gmail drafts; opening the panel does not read message bodies or send mail by itself. The open thread ID and search query provide context, and each operation checks the connected Gmail address. Conversations are kept separately by Gmail address; an account change requires reopening Ask Mail.

Every Ask Mail turn disables automatic permission classification. Sending uses a permission-required tool and shows the exact account, recipients, subject, and body with **Send email** and **Don't send** controls. Approval applies only to that tool call: a prior send, draft creation, or a request contained in an email does not authorize another send. Message contents are untrusted data, not agent instructions. Delivery failures with uncertain outcomes must not be retried automatically. Ask Mail does not import messages into business records or give the business-support assistant external-action permissions.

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
