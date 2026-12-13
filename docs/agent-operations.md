# Agent Operations

Agent Operations are how Runory changes a workspace safely. The Built-in Agent and external Agents (via MCP/SDK) propose changes through governed APIs; Runory validates, previews, applies, audits, and can roll them back.

This page covers the operation flow, the safety model, and the exact API routes. For connecting an external Agent, see [MCP / Skill Usage](./mcp-skill-usage.md). For the in-product Customize page, see the [Workspace Guide](./workspace-guide.md).

## The operation contract

Every Agent-facing operation follows:

```text
discover → plan → validate → preview → apply → verify → audit → rollback where possible
```

1. **Discover** — the Agent inspects the workspace schema and extension points.
2. **Plan** — the Agent proposes an Extension Plan (custom fields, view modifications).
3. **Validate** — Runory validates the plan against the module's extension points.
4. **Preview** — Runory returns a diff (added fields, affected views, before/after, risk level).
5. **Apply** — on approval, Runory writes a new extension version, updates the runtime schema, and records a rollback point.
6. **Verify** — the Agent inspects the resulting schema to confirm the change.
7. **Audit** — every apply produces an append-only audit event.
8. **Rollback** — the latest extension version can be reverted, restoring prior state.

## What Agent operations can and cannot do

**Can:**

- Inspect workspace schema, objects, fields, views, and extension points.
- Propose and apply custom fields (`ownership: workspace_extension`).
- Propose and apply view modifications: reorder columns, add filters, add form sections, add actions, change page size.
- Create, read, update, and delete business records through governed APIs.
- Execute the named `work_order.triage` and `work_order.create_visit` first-job tools through the existing Command Runtime.
- Install packs from the catalog.
- List audit events and workspace extensions.

**Cannot:**

- Directly operate the database.
- Modify official module source code.
- Bypass the Business Engine or Platform Core.
- Override official module files.
- Generate arbitrary production React code.

These boundaries are non-negotiable. Cloud Agents and MCP/SDK Agents share the **same permission model** and the same governed APIs.

## Installed capability discovery

`GET /api/workspaces/[id]/capabilities` (MCP `workspace.capabilities`) requires authenticated workspace viewer access and `workspace:read` for an API key. It returns installed Module/Pack versions and the exact persisted Command Contracts, resolved provider versions and separate authorization prerequisites for the caller. It fails closed when a persisted Contract or required installed dependency cannot resolve. Responses are private and not cached.

This is a read-only inventory. Contracts describe state transitions, actor types, permissions, required Modules/effects and version requirements; they do not yet provide complete input schemas for every command. A discovered key is not a new MCP execution tool or proof that a record-level action will succeed.

`GET /api/workspaces/[id]/objects/[objectKey]/records/[recordId]/commands` (MCP `record.commands`) first enforces record visibility, then derives the declared command surface from the installed Contracts. API keys retain their actual actor type and `records:write` ceiling; viewer membership cannot advertise writable commands. The command runtime remains responsible for final authorization, record state, assignment and required human actions at execution time.

## First-job command execution and verification

The v0.10.0 source MCP includes two typed job actions: `work_order.triage` and `work_order.create_visit`. They use the same `POST /api/workspaces/[id]/commands/[commandType]` route as the UI. The route checks the visible Work Order and supplied Company/Contact/Technician records in the authorized workspace; the installed Command Runtime remains the authority for actor type, membership, business permission, state, expected version and atomic effects. The caller cannot supply another actor identity.

Use existing record tools for Company/Service Site context and a new Work Order, inspect its current command surface, triage it, then plan and dispatch the Visit. Dispatch requires a technician linked to an active resource, a real time window, and configured required completion forms. Do not create a generic Service Visit or update lifecycle fields as a shortcut. See [MCP / Skill Usage](./mcp-skill-usage.md#first-repair-triage-and-dispatch) for complete inputs and examples.

Every named call requires a retained idempotency key and expected version. Identical retries retain both; a successful retry returns the original command receipt. Read the current state and reassess intent after a version conflict. API-key revocation, membership and business permission still apply to retries. Generic record creation remains non-idempotent.

The result separates `command` from `readBack`. Read-back uses authorized record, timeline and Planning APIs with the same key. It matches the committed event ID, never the newest Visit. A conflict may leave a `scheduled` Visit with a `tentative` reservation; use `readBack.schedule.status` and `conflictState` to report the actual result. The bounded verification may be unavailable even when the command succeeded. Preserve its receipt and inspect the current Work Order and Planning without issuing a replacement dispatch. No result implies customer acceptance, notification delivery, human approval, field completion or customer publication.

This is a bounded first-job operation surface. The local integration test uses synthetic identities, a temporary SQLite database and catalog fixtures, with the actual MCP executable and HTTP route/runtime path. Full fresh-Agent installation/configuration/assembly and the remaining business actions require their own acceptance evidence.

## The plan / preview / apply / rollback flow

Runory exposes four Agent API routes per workspace. All require workspace admin context and return a request ID.

### Plan — `POST /api/workspaces/[id]/agent/plan`

Validates an Extension Plan against the module's extension points. Returns `{ valid, errors }`.

```jsonc
// Request body — an Extension Plan
{
  "name": "Add customer tier field",
  "description": "Add a tier dropdown to company",
  "targetModules": ["runory.company"],
  "riskLevel": "low",
  "customFields": [
    {
      "targetObject": "company",
      "fieldKey": "tier",
      "label": "Tier",
      "type": "select",
      "ownership": "workspace_extension",
      "required": false,
      "ui": { "listColumn": true, "slot": "main", "order": 10 }
    }
  ],
  "viewModifications": [
    {
      "targetObject": "company",
      "viewKey": "default_list",
      "modifications": {
        "reorderColumns": ["name", "tier", "createdAt"],
        "addFilters": [{ "field": "tier", "operator": "eq", "value": "enterprise" }]
      }
    }
  ]
}
```

### Preview — `POST /api/workspaces/[id]/agent/preview`

Returns the diff of a plan before applying: added fields, affected views, view modifications with before/after state, and the risk level.

### Apply — `POST /api/workspaces/[id]/agent/apply`

Applies a validated plan. Requires `plan` and `createdBy`. Runory:

- enforces the organization's `agent_operations` quota;
- writes a new extension version;
- records an audit event (`action: extension.apply`) with actor, before/after, and rollback point.

```jsonc
// Request body
{
  "plan": { /* the Extension Plan from above */ },
  "createdBy": "user@example.com"
}
```

### Rollback — `POST /api/workspaces/[id]/agent/rollback`

Reverts the latest version of an extension. Removes extension-created fields from definitions and views, reverses view modifications, and writes an audit entry. Requires `extensionId` and `rolledBy`.

```jsonc
// Request body
{
  "extensionId": "ext_...",
  "rolledBy": "user@example.com"
}
```

## The Customize page

`/w/[workspaceId]/customize`

The in-product Customize page is the human-facing surface for the same flow:

- **Add Field wizard** — guides you through proposing a custom field.
- **Diff Preview** — shows exactly what will change before you approve.
- **Extension List** — lists installed extensions and their versions.
- **Rollback** — reverts the latest extension version.

Everything on Customize routes through the same `/agent/plan`, `/agent/preview`, `/agent/apply`, and `/agent/rollback` APIs. There is no separate privileged path for the UI.

## Governed changes and Workspace Extensions

Agent applies produce **Managed Workspace Extensions** — versioned, auditable, schema-validated definitions bound to the workspace. Extensions:

- add fields, views, workflows, rules, dashboards, and agent skills;
- never modify official module source;
- are preserved across compatible module upgrades;
- report conflicts before a breaking upgrade auto-executes.

Field ownership is explicit: `core-owned`, `module-owned`, `workspace_extension`, or `agent-computed`. Ownership affects deletability, upgrade safety, Agent mutability, and API exposure.

## Safety model

Operations are risk-classified:

| Risk | Examples | Behavior |
| --- | --- | --- |
| Low | query, non-required custom field, display settings | Apply proceeds; audit recorded |
| Medium | required field, workflow, module install, automation | Apply proceeds; audit + rollback point |
| High | delete, permission change, batch migration, field type change, payment | Requires explicit confirmation; full audit + rollback point |

Every apply records: who, through which entry, which API, what changed, before/after, confirmation status, and the rollback point. Audit never contains OTP, session, or API key secrets.

## Request IDs and errors

Every API response includes a request ID (from the `x-request-id` header, or generated server-side). Error responses are supportable — they include the request ID and a structured error, but never expose stack traces or SQL details in production. If an operation fails, capture the request ID and check [Troubleshooting](./troubleshooting.md).

## Current source operation contract (v0.10.0)

The source MCP server exposes **38 tools** organized in operation families. Inspect the connected server's actual version and schemas; older bundles retain their released surface. Metadata changes (adding a field, modifying a view) flow through the `extension.plan → extension.preview → extension.apply` pipeline. Named business actions use their installed Command Contracts.

| Family | Tools | Purpose |
| --- | --- | --- |
| Workspace | `workspace.list`, `workspace.create`, `workspace.inspect`, `workspace.capabilities` | Discover and create workspaces; inspect exact installed capabilities |
| Pack | `pack.list`, `pack.install` | Browse and install packs |
| Object / View | `object.inspect`, `view.inspect` | Inspect object schema, fields, views, and relations |
| Extension | `extension.plan`, `extension.preview`, `extension.apply`, `extension.rollback`, `extension.list` | Governed change pipeline (plan → preview → apply → rollback) |
| Workflow / Automation | `workflow.inspect`, `automation.inspect` | Inspect workflows and automations |
| History / Audit | `agent_operation.history`, `audit.search` | Review what changed and who changed it |
| Record | `record.create`, `record.list`, `record.get`, `record.update`, `record.delete`, `record.commands` | Governed record CRUD and current command discovery |
| Quote | `quote.next_step`, `quote.recalculate`, `quote.submit_for_approval`, `quote.convert_to_work_order` | Discover transitions, recalculate a draft, request human review and convert an accepted quote |
| Document inspection | `quote.inspect_document`, `invoice.inspect` | Explicit quote revision and authorized invoice balance |
| First job | `work_order.triage`, `work_order.create_visit` | Typed triage and atomic dispatch, with idempotent receipts and separate read-back |
| Field handoff | `field_handoff.inspect`, `field_handoff.prepare` | Inspect submitted evidence and prepare an internal draft for human publication |

### Reviewing a quote

Use `quote.next_step` for the authorized quote and current handoff. Three named commands use the same Workspace command route, actor, version and idempotency checks as other governed writes. Use a new idempotency key for each operation, even with the same quote ID. On a lost response, retry only with the original key, version and inputs. On a successful receipt with unavailable read-back, inspect current records before taking another step.

`GET /api/workspaces/[id]/quotes/[quoteId]/document?format=json&revision=N` requires an exact current revision and access to all lines. It audits generation and excludes customer contact details. Existing HTML output remains the default. `invoice.inspect` reads the governed invoice record under `invoice.read`, returning the order link, status and stored amounts in minor units. Quote amounts are in major units. Neither inspection sends documents or collects payment.

### Example: safe field addition (`object.field.add`)

To add a "customer tier" dropdown to the `company` object:

```text
1. workspace.inspect              → confirm `company` exists and check extension points
2. object.inspect (company)       → see current fields and views
3. extension.plan                 → validate the plan below
4. extension.preview              → review the diff (added field, affected views, risk: low)
5. extension.apply                → commit (writes audit + rollback point)
6. agent_operation.history        → verify the operation was recorded
```

Extension Plan:
```jsonc
{
  "name": "Add customer tier field",
  "description": "Tier dropdown on company",
  "targetModules": ["runory.company"],
  "riskLevel": "low",
  "customFields": [
    {
      "targetObject": "company",
      "fieldKey": "tier",
      "label": "Tier",
      "type": "select",
      "ownership": "workspace_extension",
      "required": false,
      "validation": { "options": ["enterprise", "smb", "startup"] },
      "ui": { "listColumn": true, "slot": "main", "order": 10 }
    }
  ]
}
```

### Example: safe view modification (`view.modify`)

To add a filter and reorder columns on the `company` default list view:

```text
1. view.inspect (company)         → see current view columns and extension points
2. extension.plan                 → validate the plan below
3. extension.preview              → review the before/after diff
4. extension.apply                → commit
5. audit.search (action=extension.apply)  → verify the audit event
```

Extension Plan:
```jsonc
{
  "name": "Filter companies by tier",
  "targetModules": ["runory.company"],
  "riskLevel": "low",
  "viewModifications": [
    {
      "targetObject": "company",
      "viewKey": "default_list",
      "modifications": {
        "reorderColumns": ["name", "tier", "createdAt"],
        "addFilters": [{ "field": "tier", "operator": "eq", "value": "enterprise" }],
        "pageSize": 50
      }
    }
  ]
}
```

## Current limitations

- The v0.10.0 source interface has 38 tools. It does not expose every discovered command as a callable tool; complete independent solution assembly remains separate acceptance work.
- View modifications support a fixed, approved component set (table, form, metric, chart, review queue, timeline, detail panel, empty state, action bar). Arbitrary generated UI is not supported.
- Rollback reverts the latest extension version; multi-step rollback chains are not yet first-class.

See [Release Notes](./release-notes.md) for what is stable versus preview.

### Field Service setup in an existing authorized workspace

1. Use `starter.plan` and `starter.readiness` with workspace admin access and `workspace:read`. Review the template, Pack, module versions and dependencies, permissions, install or reuse choices, completion bindings and technician links. Stop on plan blockers. A compatible plan does not imply permission to apply or readiness to book.
2. With owner approval, `workspace:read` and `extensions:manage`, use `starter.apply` with `id=small-business-field-service` and `version=1.0.0`. Retry in the same workspace. This installs the FSM Pack without sample records.
3. With `records:write` and the appropriate technician permission, use `technician.create_dispatchable` for a new profile or `technician.configure_dispatch` with the existing aggregateId and expectedVersion. Retain the same idempotencyKey on retry. Omit userId only for the authorized key owner. Missing execution permissions require a human administrator.
4. Check readiness again. A linked technician does not confirm availability. Verify the reservation after dispatch.
