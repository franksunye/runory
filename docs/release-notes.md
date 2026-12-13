# Release Notes

This changelog covers Runory Cloud and the self-hosted engineering preview. Runory Cloud is in **Cloud Early Access / v0.4 public free preview**.

For the v0.1 release definition and acceptance matrix, see [v0.1.0 Cloud Early Access](./releases/v0.1.0-cloud-early-access.md). For concepts and terminology used here, see [Concepts](./concepts.md).

## Self-hosted engineering preview — 2026-12-13

The [published engineering preview](https://github.com/franksunye/runory/actions/runs/49083257714) supports a private Linux amd64 Docker Compose installation with Field Service Management and Sales Quote. Use an empty volume. Retain any November preview data separately. Follow the installation guide shipped with your download.

[Desktop and mobile Chromium checks](https://github.com/franksunye/runory/actions/runs/49079896520) verified owner login, setup without sample records, a confirmed appointment, idempotent replay and key revocation through the packaged MCP server. The [public download trial](https://github.com/franksunye/runory/actions/runs/49100071253) used a scripted owner. Unassisted Agent installation and production support remain outside the verified scope.

## Product experience release candidate — 2026-12-11

This candidate connects call intake, dispatch and field handoff in the existing product. Production promotion is tracked in [release issue #16](https://github.com/franksunye/runory/issues/16) and requires the exact commit's Release Gate and a verified production database backup.

- **Calls and dispatch.** Calls show recorded customer, site, equipment and intake evidence. A candidate technician/time opens the linked work order's existing Plan & dispatch form for confirmation. The governed command creates the real Visit and its execution tasks; conflicts remain tentative and visible. Call and calendar views retain links through the work order, including multiple Visits.
- **Human follow-up.** Call reviewers can save a reason, priority and callback window, start handling it, and complete or cancel it. Changes persist with the signed-in reviewer's audit identity. Closing all follow-ups marks the call resolved. These records do not send a notification or place a call.
- **Field evidence and customer handoff.** Technicians submit the dispatch-pinned completion form from the mobile Visit. Authorized Agents can inspect field evidence and prepare a report through the two new `field_handoff` MCP tools. An organization Owner edits and publishes the customer version in the work order's Customer handoff tab. Existing customer access links expose published reports only.
- **Release compatibility.** The production dependency update and browser-journey fix preserve the existing release gate. Migration compatibility is verified before promotion because the deployed product predates this candidate.

Availability cards compare visible Runory calendar entries. They do not certify technician qualifications, reserve an external calendar, or notify the customer. Rule-changing through an Agent remains outside this release.

## Self-hosted B1 engineering preview — 2026-11-25

The source-pinned preview bundles FSM and Sales Quote for a single Linux amd64 Docker/Compose instance with local SQLite and attachment storage. Two separate Codex sessions installed the public bundle, used real Owner authorization, and verified a synthetic customer in the browser and packaged MCP before and after restart. Both trials verified read-only write denial and immediate rejection of revoked keys. The release is scoped to engineering evaluation with synthetic data. [Official prerelease](https://github.com/franksunye/runory/releases/tag/self-host-preview-4263776cac8451c0bda3488a8d87406c6d120ab7) · [Installation guide](../deploy/self-host/AGENT-INSTALL.md) · [Acceptance record](./releases/agent-first-b1-acceptance-2026-11-25.md)

## v0.8.x — Product Maturity and Customer Access (in progress)

`v0.8` delivers the customer-access platform, Stripe Connect Direct Charge integration, view preferences, and UI surface maturation. The binding specification is [v0.8 Product Maturity Technical Spec](./product/v0.8-product-maturity-technical-spec.md).

### What ships in v0.8

- **Customer Access Platform.** Signed, opaque access tokens exchanged for HttpOnly session cookies. Customers can view quotes, accept quotes, view work order status, view invoices, initiate checkout, and view payment status — all through server-derived inputs with no browser-authoritative values.
- **Stripe Connect Direct Charges.** Checkout Sessions and refunds execute on the merchant's Connected Account, not the platform account. The server resolves the Connect account from the database and verifies readiness before any payment activity.
- **Connect Onboarding.** Stripe-hosted Express onboarding through the outbox pattern. Account links are created via Stripe API and persisted for the frontend to redirect.
- **Connect Webhook Reliability.** Extended event coverage (checkout.session.completed, payment_intent.payment_failed, checkout.session.expired, payment_intent.processing, refund.updated, account.updated). Idempotent deduplication via provider_event_reference. HTTP 500 on genuine failures to trigger Stripe retry.
- **Security Boundaries.** Same-origin validation, IP + grant fingerprint rate limiting, workspace/root/subject context verification on token exchange, and sampled access-denied audit.
- **Stale Account State Guard.** `assertConnectReady` rejects accounts whose `last_synced_at` exceeds a 24-hour threshold, preventing operations on potentially revoked or restricted accounts.
- **View Preferences.** ViewBar with ViewSelector, FilterBar, ColumnSettings, PageSizeSelector, Save, Save as View, Reset, Rename, and Delete — forming a complete view configuration closed loop.
- **UI Surface Maturation.** Standardized state components (EmptyState, LoadingState, ErrorState), unified field rendering with 9 type-specific renderers, shared layout primitives, desktop/mobile responsive consistency, and permission-filtered action rendering.

### Stripe Connect implementation status

| Capability | Status |
| --- | --- |
| Direct Charge checkout on Connected Account | Implemented |
| Refund on Connected Account | Implemented |
| Connect onboarding via Stripe API | Implemented |
| Connect webhook event coverage | Implemented |
| Readiness guard with staleness check | Implemented |
| Customer mutation security boundaries | Implemented |
| Stripe sandbox evidence (payment, refund, webhook, signature) | Completed 2026-07-29 |
| Stripe Connect platform enrollment | Required for real Direct Charge |
| Production live-money evidence | v1.0 |

### Not yet available in v0.8

- Stripe Connect platform enrollment (required to create real Connected Accounts for two-merchant Direct Charge)
- Production live-money payment processing (v1.0)
- Application fee collection (post-GA decision)

## v0.4.x — Public Free Launch (in progress)

`v0.4` is the first publicly usable free launch of Runory Cloud. It is not about adding more business packs or deeper runtime features — it is about making Runory usable by the expected first audience: English-first users, open-source-curious developers, SMB operators trying Cloud for free, and builders using MCP/Skill/Agent workflows.

### What ships in v0.4

- **English-first product UI.** English is the default and complete language; Chinese remains available for local demos. Shared components and dynamic object pages are i18n-complete; locale fallback always returns English.
- **Public website and documentation.** Home, Product, Packs, Open Source, Pricing, Docs, and Changelog pages. The docs index links to [Getting Started](./getting-started.md), [Concepts](./concepts.md), [Workspace Guide](./workspace-guide.md), [Packs and Modules](./packs-and-modules.md), [Agent Operations](./agent-operations.md), [MCP / Skill Usage](./mcp-skill-usage.md), [SDK / Module Development](./sdk-module-development.md), [Admin / Governance](./admin-governance.md), [Troubleshooting](./troubleshooting.md), and these release notes.
- **Free plan only.** No Stripe, no billing, no payment method. Fair-use limits may apply; paid plans will be announced before enforcement.
- **MCP / Skill / Agent Operations 1.0 (stable).** The Runory MCP server (`apps/mcp`) exposes 21 stable operation-family tools. External Agents (Codex, Trae, Cursor, Claude Code) connect via stdio transport and operate workspaces through the same governed APIs the Cloud UI uses.
- **Canonical demo journey.** A new user can create a workspace, install an official pack, load demo data, use the workbench, perform a safe customization, and inspect audit.

### Iteration milestones

- **v0.4.0 — Foundation cleanup and architecture lock.** The dynamic object route shell `/w/[workspaceId]/[objectKey]` is the only default object page path. Legacy fixed object route wrappers were removed. Navigation API is current-only (no legacy array fallback). Local dev migration state is reliable.
- **v0.4.1 — English-first product UI.** Workspace shell, dashboard, pack install, dynamic object pages, customize/extension surfaces, workflows, automations, errors, request IDs, empty states, and toasts are English-complete.
- **v0.4.2 — Website and documentation launch surface.** Public pages and this documentation set.
- **v0.4.3 — Free onboarding and canonical demo journey.** Clear onboarding path, visible free-plan boundaries, reliable install/demo data, dashboard next-step guidance.
- **v0.4.4 — MCP / Skill / Agent Operations 1.0 and release gate.** The **stable MCP interface** ships here. 21 operation-family tools (workspace, pack, object, view, extension, workflow, automation, history, audit, record). Operation schemas documented; the agent can inspect, plan, preview, apply, verify, audit, and roll back. Operation safety model documented with examples for safe field addition and view modification. Release quality gates pass.

### v0.4.4 deliverables

- **21 stable MCP tools** replacing the former `runory.*` preview naming:
  - Workspace: `workspace.list`, `workspace.create`, `workspace.inspect` (unified discovery)
  - Pack: `pack.list`, `pack.install`
  - Object / View: `object.inspect`, `view.inspect`
  - Extension pipeline: `extension.plan`, `extension.preview`, `extension.apply`, `extension.rollback`, `extension.list`
  - Workflow / Automation: `workflow.inspect`, `automation.inspect`
  - History / Audit: `agent_operation.history`, `audit.search`
  - Record CRUD: `record.create`, `record.list`, `record.get`, `record.update`, `record.delete`
- **`object.field.add` and `view.modify`** are accomplished through the `extension.plan → extension.preview → extension.apply` pipeline. They are not single-shot tools because every governed change must be previewable and auditable.
- **Operation safety model** documented with risk classification (low / medium / high) and examples for safe field addition and view modification.
- **MCP server tests** — 10 tests verifying tool count, names, schemas, and absence of legacy `runory.*` naming.
- **Updated documentation** — [MCP / Skill Usage](./mcp-skill-usage.md), [Agent Operations](./agent-operations.md), and this file reflect the stable 21-tool surface.
- **Updated Skill** — `skills/runory-smb-poc/SKILL.md` documents all 21 tools with usage examples.

### Stable vs preview in v0.4

| Area | Status |
| --- | --- |
| Email OTP auth, sessions, RBAC | Stable |
| Organization/Workspace tenancy, tenant isolation | Stable |
| Pack install from Stable catalog, demo data | Stable |
| Dynamic object route shell, schema-driven UI | Stable |
| Managed Workspace Extensions (plan/preview/apply/rollback) | Stable |
| Audit trail, API keys, export, trash/restore | Stable |
| English-first UI | Stable |
| MCP server and external Agent operations | Stable (v0.4.4) |
| SDK / module development | Private/preview |
| Paid billing, Stripe | Not available |
| Enterprise SSO (OIDC/SAML/SCIM) | Not available |
| Private/on-premise production delivery | Not available |

### Non-goals for v0.4

Stripe, paid subscription plans, invoice/payment collection, enterprise SSO, SOC 2 claims, multi-region compliance claims, official marketplace monetization, and a large-scale partner program are explicitly excluded.

## v0.3.x — Runtime and Experience

`v0.3` delivered the runtime experience and i18n foundation that v0.4 builds on.

### What shipped

- **i18n infrastructure.** `LocaleProvider` with `{param}` interpolation, 306+ message keys (`en` + `zh`). All 13 shared components migrated (SchemaForm, SchemaTable, SchemaField, NavigationShell, EarlyAccessBanner, ObjectListPage, ObjectDetailPage, ObjectCreatePage, WidgetRenderer, DashboardEditMode, ExtensionPanel, AddFieldWizard, AuditTimeline). `formatRelativeTime` unified into SchemaTable.
- **Runtime experience.** Metadata-driven object runtime, workflow runtime, event system, and audit. Module lifecycle, extension boundary, and agent permission boundary.
- **Dynamic routes.** The dynamic object route shell became the default. Explicit product pages (dashboard, modules, customize, workflows, automations, audit, export, trash, settings, members, landing-pages) coexist with the dynamic shell.
- **Pack-aware permission groups.** Added in v0.3.6 — packs declare permission groups like `sales_admin`, `sales_agent`, `sales_viewer`.
- **Cross-pack module sharing.** Packs reuse shared modules (company, contact, task) without duplication; terminology overlays relabel shared objects without forking them.

### Deferred to v0.4

Workspace page-level i18n migration (hardcoded strings in composite pages), mobile/responsive pass, accessibility pass, and public-page performance pass. These are mandatory inputs to v0.4 launch readiness.

## v0.2.x — Pack Foundation and Workbench

`v0.2` established the pack/module system and the operational workbench.

### What shipped

- **Pack foundation.** The pack as commercial delivery unit combining modules. Pack manifests with `modules`, `defaultTemplate`, `dashboard.defaultLayout`, and `onboardingChecklist`.
- **Shared module composition.** Multiple packs depend on the same shared business modules without duplicate install or navigation chaos (validated by `shared-business-consumer-pack`).
- **Terminology overlays.** Packs relabel shared objects (e.g. `company` → "Customer") without forking the object definition (v0.2.3).
- **Operational workbench.** Dashboard widgets across metrics, trends, lists, and activity zones; pack-specific workbench layouts for CRM, FSM, Sales Quote, Marketing, Customer Service, and After-sales.
- **Official pack portfolio.** CRM Lite, FSM, Sales Quote, Marketing Capture, Customer Service, After-sales, and the exploratory AI Visibility / GEO Seed Pack.

## v0.1.0 — Cloud Early Access

`v0.1.0` moved Runory from proof of concept into controlled Cloud Early Access. The full release definition, acceptance matrix, and required end-to-end scenarios are in [v0.1.0 Cloud Early Access](./releases/v0.1.0-cloud-early-access.md).

### Release thesis

> Runory has the first complete Cloud baseline to safely host Organizations/Workspaces, manufacture and release Modules/Packs/Templates, extend business capability through governed Agents, and continuously upgrade without breaking user data or Workspace Extensions.

It was not feature-complete 1.0 and not large-scale GA.

### Target users

Internal platform engineering/operations, invited early SMB trial customers, and design partners validating CRM Lite. Invite-only Early Access with the `early_access` entitlement. No production-grade SLA. No third-party module publishing.

### Canonical v0.1 journey

```text
Email OTP → Organization + default Workspace → Cloud UI
→ install CRM Lite Pack from Stable Catalog
→ create/view Customer and Contact data
→ Agent proposes a Customer custom field
→ user reviews Diff and approves Apply
→ UI shows the new field; Audit records the operation
→ SDK toolchain builds and submits a new runory.customer version
→ platform validates and publishes the immutable artifact
→ workspace generates an Extension Compatibility Report
→ workspace admin approves the upgrade
→ data and Extensions remain usable
```

### What shipped

- **SaaS Core.** Passwordless Email OTP and server-side sessions; User/AuthIdentity, Organization, Workspace; membership and fixed RBAC; invitations and Owner invariant; unified RequestContext and tenant isolation; append-only audit; workspace API keys; versioned Platform Migration; `early_access` entitlement and anti-abuse quotas; workspace export/archive/restore/purge; managed database backup and recovery runbook.
- **Platform Runtime.** Metadata-driven Object/Field/View/Form; schema-driven UI; Module/Pack install runtime; Managed Workspace Extension plan/preview/apply/audit/rollback; module and Extension ownership boundary; governed API shared by UI and Agent.
- **Catalog & Release Control Plane.** Official/Internal immutable artifact registry; module/pack/template versions; structured validation runs and sandbox evidence; Internal/Beta/Stable channels; pack dependency resolver and frozen lock; workspace install/upgrade compatibility report; allowlisted rollout with pause and failure isolation; Platform Catalog Console and Workspace Module Center; human Release Manager approval for Stable.
- **Internal SDK Toolchain.** `@runory/sdk` typed manifest authoring; `runory validate/test/build --json`; install/upgrade/Extension fixture harness; reproducible artifact, provenance, checksum, and secret/path safety; `publish --channel internal` candidate adapter with no Stable bypass; Runory Module Skill.
- **Reference Business Capability.** `runory.customer`, `runory.contact`, `crm-lite-pack`, `small-business-crm` template; Customer/Contact CRUD; dashboard, navigation, empty/loading/error states; the Customer custom field Extension scenario.

### Explicit non-goals for v0.1

Team, custom roles, field/record ACL, OIDC/SAML/SCIM, third-party marketplace and publisher onboarding, Cloud code editor / arbitrary SQL editor, service accounts, advanced workflow runtime, seat/usage/add-on billing, public self-service paid signup, private/VPC/on-premise production delivery, data residency, per-tenant database, customer-managed encryption keys, SOC 2 / ISO 27001, formal SLA, and multi-region disaster recovery.

### Compatibility promise

- No silent loss of user business data.
- Published Catalog Versions are immutable.
- Platform Migrations remain traceable and replayable.
- Workspace Extension compatibility is visible before upgrade.
- Breaking Module upgrades never auto-execute.
- API and Manifest may evolve, but breaking changes carry a version and migration note.

## Feedback

Runory is free during the v0.4 public preview. If you hit a problem, capture the request ID and check [Troubleshooting](./troubleshooting.md). Release notes, the changelog, known limitations, and a feedback path are part of the v0.4 release assets.
