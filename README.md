# Canmore

**A business workspace for keeping track of operations, understanding what is happening, and deciding what to do next.**

Canmore is the customer-facing brand for FinGage, the business platform in this private fork. It brings inventory, income, expenses, payroll records, and business context into one desktop experience. [Rowboat](https://github.com/rowboatlabs/rowboat) provides the underlying assistant, integrations, and Electron runtime.

The long-term direction is a workspace that connects reliable business records with useful, explainable assistance: an owner can check stock, understand upcoming obligations, investigate a customer question, and review a suggested next step without switching between disconnected tools. People remain in control of business changes and external actions.

> **Current state:** Canmore is an evolving product, not a complete accounting, payroll, or tax platform. Some screens use illustrative demo figures. Features described under **Potential capabilities** are ideas or planned work, not promises of availability or delivery dates.

## Canmore at a glance

![Canmore financial overview](assets/screenshots/overview.png)

The screenshots use bundled demo data in an isolated local profile. Financial figures are illustrative, not audited statements. See the [demo guide](docs/fingage-demo-guide.md) for a walkthrough and limitations.

<details>
<summary>More screenshots</summary>

### Inventory and reorders

![Canmore inventory ledger with stock counts and reorder requests](assets/screenshots/inventory.png)

### Income ledger

![Canmore income ledger with illustrative invoices](assets/screenshots/income-ledger.png)

### Financial reports

![Canmore illustrative profit-and-loss report](assets/screenshots/reports.png)

</details>

## What Canmore can do today

| Area | Current capability |
| --- | --- |
| **Business workspace** | Create and switch between businesses for the active Rowboat user; maintain business profiles and saved records scoped to each business. |
| **Inventory** | Manage products, scan a barcode or SKU, review and record stock movements, and inspect movement history and low-stock requests. Track reserved and committed quantities for a configured location. |
| **Reorders** | Save restock requests, create an editable supplier email draft through a connected mail provider, and record receipt of an order. Saving a request does not place an order. |
| **Income and expenses** | Maintain invoice and bill records and export the active business's saved data. |
| **Payroll and tax organization** | Keep employee/payroll records and filing-deadline display records. Payroll is a demonstration workflow, not a payment or filing service. |
| **Support assistant** | Ask questions about the current business and saved records, including stock availability. With a verified Gmail connection, search and read mail, prepare drafts, and review individual sends. Business-record access is read-only. |
| **Context and voice** | Explicitly review and share selected knowledge notes with a Support conversation. Push-to-talk uses OpenAI transcription and speech services and can answer inventory questions for a configured location. |
| **Forecasting** | See a seven-day estimate of recorded units sold based on the preceding 28 complete days, when sufficient movement history is available. Demo mode is simulated. [Forecast details and limitations](apps/x/docs/fingage-sales-forecast.md). |
| **Connections and exports** | Open Rowboat's Connected Accounts and MCP settings. Export inventory, invoices, bills, payroll, and summary data as CSV. Available integrations depend on the runtime and authorization. |

Support conversations are personal and device-local, scoped by business and Gmail account. Shared knowledge notes require explicit review, and access is cleared on restart. Gmail sends require approval for each message. See the [integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md#support-assistant) for the full boundaries.

### Important limitations

- The profit-and-loss presentation is demo data, not an audited statement; tax figures and deadlines are organizational aids, not tax advice.
- No direct deposit, bank transfer, automatic tax filing, or external submission is performed. Connector import and review flows are not implemented.
- Businesses are isolated for the active Rowboat user; shared-account and cross-user business access are not implemented. Local records and Support history do not sync between devices.
- Exports are data extracts, not backups or official filings. Review the [demo guide](docs/fingage-demo-guide.md) and [business-data guide](apps/x/docs/fingage-business-data.md) before relying on stored data.

## Potential capabilities

These describe the direction Canmore could take beyond its current implementation. They are **not available features** unless specifically identified above; they require design, implementation, and validation.

### Connected business data

- Review and approve imports from connected email, calendar, accounting, commerce, and other services, with clear source and freshness information.
- Bring customer, supplier, purchase, and transaction context together without silently turning external content into business records.
- Support more than one connected mail provider with explicit account selection.

### Better inventory and purchasing

- Extend availability across multiple locations and help identify stockout risks, sales velocity, seasonal demand, and reorder points.
- Prepare supplier orders or browser carts from reviewed restock needs, while requiring confirmation before a purchase or payment.
- Use voice to initiate a purchasing workflow with a visible review of the supplier, item, quantity, and action.

### Explainable financial insights

- Move beyond the current units-sold estimate toward cash-flow projections, invoice payment risk, unusual expense changes, and other evidence-backed insights.
- Show the calculation period, assumptions, evidence, and model version; distinguish estimates from recorded facts.
- Let users review, dismiss, or act on recommendations and retain an insight history. The assistant could explain calculations and add authorized context, rather than inventing numeric forecasts from chat alone.

### Tax and accountant workflows

- Add jurisdiction and tax-year profiles, expense categorization, sales-tax tracking, estimates, and missing-receipt identification.
- Prepare accountant-ready exports and evaluate specialist tax integrations. Any future filing or external submission would require explicit review and approval.

### A more capable assistant

- Provide selected-record and date-range context, alongside the screen and business context already supplied to Support.
- Help users investigate questions across approved business data, explicitly shared notes, and connected sources while identifying where information came from.
- Explore approval-gated workflows for proposed actions; keep business changes and external sends under user control.

The [integration plan](FINGAGE_ROWBOAT_INTEGRATION_PLAN.md) describes the detailed work, dependencies, and outstanding decisions. Potential capabilities above are not a committed roadmap.

## How it fits together

Canmore owns the business-facing interface and domain records. Rowboat supplies the assistant runtime, connected-account and MCP flows, and privileged Electron services. The integrated app uses a single Electron renderer and typed preload APIs; it does not embed a separate app in an iframe.

```mermaid
flowchart LR
  User --> Canmore["Canmore / FinGage UI"]
  Canmore --> API["Typed preload API"]
  API --> Business["Business records and analytics"]
  API --> Rowboat["Rowboat runtime and Electron services"]
  Business --> Storage["Local files or PostgreSQL"]
  Rowboat --> Services["Authorized models and connected services"]
```

Business records are the source of truth for business workflows. External sources provide context, not automatic imports. Model providers and connected services receive data needed for the requested operation; reviewing a note before sharing it with Support is especially important. See the [integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md) for data ownership, approvals, and error behavior.

## Run the integrated desktop app

**Prerequisites:** Git, Node.js 22 or 24, and pnpm 10.20.0. The two workspaces use linked dependencies, so build Harbor before installing the desktop workspace.

```bash
git clone https://github.com/kgajwan1/rowboat-private.git
cd rowboat-private
cd apps/harbor
pnpm install --frozen-lockfile
pnpm -r build
cd ../x
pnpm install --frozen-lockfile
npm run dev
```

Access to the private repository is required. The app runs through the native Electron workspace. The root Vite app is a standalone prototype, not the integrated Canmore runtime.

### Storage and optional services

- **Local storage:** Without `FINGAGE_DATABASE_URL`, business records use per-business files under Electron's `userData/fingage-business` directory. Back up this directory with the app closed.
- **PostgreSQL:** Configure `FINGAGE_DATABASE_URL` in `apps/x/apps/main/.env` using a runtime credential. Database migrations are a separate deployment operation and TLS verification is required. Follow the [business-data guide](apps/x/docs/fingage-business-data.md) for setup, migrations, access, and recovery; never commit credentials.
- **Assistant and integrations:** Configure the desired model and connected services in Rowboat settings. Google connection setup is documented in [Google setup](google-setup.md). Voice Support requires an OpenAI provider and API key; Gmail features require a verified connection and the necessary scopes.

A configured database failure is shown rather than silently switching to local storage. Check the storage notice before relying on changes.

### Test and package

From `apps/x`, `npm test` runs the workspace tests and `npm run typecheck` runs the workspace type checks. The demo guide includes a [manual QA checklist](docs/fingage-demo-guide.md#demo-qa-checklist).

For a desktop package, after installing and building the workspaces above, run from the repository root:

```bash
cd apps/x/apps/main
npm run package
```

The unpacked application is written under `apps/x/apps/main/out/`. For an unsigned local build, set `ROWBOAT_SKIP_CODE_SIGNING=1` when running the package command.

## Repository guide

| Path | Purpose |
| --- | --- |
| [`apps/x/apps/renderer/src/fingage`](apps/x/apps/renderer/src/fingage) | Canmore interface and business screens |
| [`apps/x`](apps/x) | Electron app, Rowboat runtime, and related packages |
| [`apps/harbor`](apps/harbor) | Harbor Spaces server and protocol |
| [`src`](src) | Standalone FinGage prototype; not the integrated desktop app |
| [Demo guide](docs/fingage-demo-guide.md) | Walkthrough, backup guidance, and known limitations |
| [Business-data guide](apps/x/docs/fingage-business-data.md) | Persistence, migrations, Support access, and recovery |
| [Integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md) | Architecture, data boundaries, and approvals |
| [Integration plan](FINGAGE_ROWBOAT_INTEGRATION_PLAN.md) | Implementation details and potential next steps |

For upstream Rowboat capabilities and downloads, see the [Rowboat project](https://github.com/rowboatlabs/rowboat). Upstream releases are not Canmore builds. This repository is licensed under [Apache 2.0](LICENSE).
