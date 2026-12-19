# Canmore

**A business workspace for understanding your operations and moving work forward.**

Canmore brings inventory, finances, business records, and an AI assistant together in one desktop experience. It is the customer-facing brand for FinGage, built on Rowboat's assistant and Electron runtime.

The goal is simple: give business owners a clearer picture of what is happening, connect the context behind it, and make the next decision easier. From checking stock to investigating an invoice or preparing a supplier order, Canmore is designed to keep the relevant information and the people making decisions in the same workflow.

This document describes the product vision. For implementation details and limitations, see the [main README](README.md) and [demo guide](docs/fingage-demo-guide.md).

![Canmore business overview](assets/screenshots/overview.png)

## One place for business operations

### Inventory and purchasing

Keep a view of products, stock levels, and movement history. Find items by name, SKU, or barcode; review stock changes; and follow low-stock items through reordering and receipt.

Canmore is designed to connect on-hand stock with reservations, commitments, and available quantities, with a path toward supporting multiple locations. Sales trends, demand signals, and reorder recommendations can help identify what needs attention. Supplier communication and purchasing workflows bring the item, quantity, and order context together for review before an external action.

![Canmore inventory ledger](assets/screenshots/inventory.png)

### Income, expenses, and cash flow

Bring invoices and bills into the same workspace as inventory and business activity. Review receivables and outflows, track obligations, and explore the factors affecting the business's financial position.

Canmore's direction includes cash-flow projections, invoice payment risk, unusual expense changes, and financial insights grounded in recorded data. Estimates should be distinguishable from actual records, with their assumptions and evidence available for review.

![Canmore income ledger](assets/screenshots/income-ledger.png)

### Payroll, tax, and reporting

Organize employee and payroll records, filing deadlines, and business profile information alongside day-to-day operations. Reporting brings the financial picture together, while exports make saved data easier to share and review.

The wider vision includes tax profiles, categorization, sales-tax tracking, estimates, missing-receipt checks, and accountant-ready information. Tax calculations and any future submissions should make their assumptions clear and remain subject to human review.

![Canmore financial report](assets/screenshots/reports.png)

The screenshots contain illustrative demo data; the financial report is not an audited statement.

## An assistant with business context

Canmore Support is designed to help answer questions using the active business and the context a person chooses to provide. Ask about stock, invoices, outstanding bills, or the information needed for a customer or supplier conversation.

The assistant can combine business records with authorized sources and explicitly shared knowledge notes. Connected email can provide live context for a question or an editable draft for review. Voice offers another way to ask for information, such as whether an item is available.

The intended experience is not just an answer: it is an answer with relevant evidence, clear limitations, and a useful next step. Users remain responsible for approving external sends and reviewing proposed actions.

## Connected context, controlled actions

Business information often lives in more than one place. Canmore uses Rowboat's connected-account and MCP capabilities to bring external services into the workflow, with the aim of connecting email, calendars, documents, and other business tools to the information they help explain.

External content should remain identifiable by source and freshness. It is context until a user reviews and approves an import; it does not silently become a business record. Purchasing, payments, messages, filings, and other consequential actions should be visible to the user and subject to appropriate confirmation.

## Built for clarity and control

- **Business-scoped records:** Separate businesses and their records within the active user's workspace.
- **Explainable insights:** Show the period, assumptions, and evidence behind an estimate rather than presenting a prediction as a fact.
- **Human review:** Keep decisions about external communication and consequential actions with the user.
- **Deliberate context sharing:** Share knowledge notes with Support only after reviewing them; connected services and model providers receive information needed for requested operations.
- **Durable data:** Store business records locally or in configured PostgreSQL, with documented recovery procedures.

See the [integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md) for the implemented security and approval boundaries, and the [business-data guide](apps/x/docs/fingage-business-data.md) for storage and recovery.

## How it fits together

Canmore owns the business-facing interface and records. Rowboat provides the assistant runtime, integrations, and Electron services. The integrated desktop app uses typed preload APIs and a single renderer.

```mermaid
flowchart LR
  User --> Canmore["Canmore workspace"]
  Canmore --> API["Typed preload API"]
  API --> Records["Business records and analytics"]
  API --> Rowboat["Rowboat assistant and Electron services"]
  Records --> Storage["Local files or PostgreSQL"]
  Rowboat --> Services["Authorized models and connected services"]
```

## Run the desktop app

The integrated app runs in the native Electron workspace. Use Node.js 22 or 24 and pnpm 10.20.0. Build Harbor before installing the desktop workspace because the workspaces use linked dependencies.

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

Repository access is required. The root Vite project is a standalone prototype, not the integrated desktop app.

By default, business data is stored in local per-business files. To use PostgreSQL, configure `FINGAGE_DATABASE_URL` for the Electron main process and follow the separate migration and recovery procedures in the [business-data guide](apps/x/docs/fingage-business-data.md). Configure the desired model and integrations in Rowboat settings; [Google setup](google-setup.md) covers connecting Google services.

From `apps/x`, run `npm test` for workspace tests or `npm run typecheck` for type checks.

## Explore the repository

- [Main README](README.md) — current capabilities, limitations, setup, and packaging.
- [Demo guide](docs/fingage-demo-guide.md) — walkthrough, backup guidance, and QA.
- [Business-data guide](apps/x/docs/fingage-business-data.md) — persistence, migrations, Support access, and recovery.
- [Integration contract](FINGAGE_ROWBOAT_INTEGRATION_CONTRACT.md) — architecture, data boundaries, and approvals.
- [Integration plan](FINGAGE_ROWBOAT_INTEGRATION_PLAN.md) — detailed work and dependencies.
- [Rowboat](https://github.com/rowboatlabs/rowboat) — the upstream assistant project.

Licensed under [Apache 2.0](LICENSE).
