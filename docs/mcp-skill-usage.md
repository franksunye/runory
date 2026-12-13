# MCP / Skill Usage

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `customization` |
| Applies to | Existing MCP/Skill usage and Agent-first direction |
| Owner | Product / Engineering |
| Last reviewed | 2026-12-13 |
| Supersedes | — |
| Superseded by | — |

Runory can be driven by external Agents — Codex, Trae, Cursor, Claude Code, or any MCP-compatible client — through a Model Context Protocol (MCP) server and a Runory Skill. This page explains what MCP is for in Runory, what the Skill is, what Agent operations can and cannot do, and how to run safe customization end to end.

For the operation contract and API routes, see [Agent Operations](./agent-operations.md). For SDK-based module development, see [SDK / Module Development](./sdk-module-development.md).

## What MCP is for in Runory

MCP (Model Context Protocol) is the channel through which a personal Agent reads the Runory Skill and then calls Runory tools to operate a workspace. The Agent runs in your environment (your laptop, your IDE, your CI); Runory only validates and executes governed operations.

Runory does **not** call LLM APIs. The MCP server exposes tools that return structured data; the Agent decides what to propose. All operations route through the same governed APIs the Cloud UI uses — MCP and the Cloud UI share one permission model.

```text
Personal Agent (Codex / Trae / Cursor / Claude Code)
  │  reads the Runory Skill
  ▼
Runory MCP Server (stdio)  →  Runory Cloud API  →  Platform Core
```

## What the Runory Skill is

The Runory Skill is the instructions an Agent reads to understand how to operate Runory correctly: which tools to call, in what order, what a valid Extension Plan looks like, and how to keep changes safe. The Skill is loaded by the Agent; the MCP server provides the executable tools.

The Skill + MCP combination is an external operations surface. External Agents are the primary product users; MCP, CLI, API and SDK must share the same governed Runtime and human UI contracts. This guide describes existing usage, not a guarantee of complete deployment or named business-command coverage. The [Agent-first Product Strategy](product/agent-first-product-strategy.md) defines the target full journey and its acceptance.

## What Agent operations can and cannot do

**Can:**

- Inspect workspace status, schema, objects, fields, and views.
- List and search the catalog; install packs.
- Create, read, update, delete records.
- Triage a Work Order and plan/dispatch a Service Visit through the two named first-job commands, when installed and authorized.
- Propose, preview, apply, and roll back Workspace Extensions (custom fields and view modifications).
- List audit events and extensions.

**Cannot:**

- Directly operate the database.
- Modify official module source.
- Bypass the Business Engine or Platform Core.
- Generate arbitrary production UI code.

See [Agent Operations](./agent-operations.md) for the full safety model.

## The Runory MCP server

The MCP server lives in `apps/mcp` and uses stdio transport. For source development:

```bash
pnpm --filter @runory/mcp start
```

### Self-hosted bundle

For the bounded independent preview, the prebuilt image includes the existing stdio server. Run `bash runory.sh mcp` from the extracted bundle with an authorized scoped `RUNORY_API_KEY` and `RUNORY_WORKSPACE_ID` supplied securely by the MCP client. No host Node.js/pnpm or source checkout is required. See the [Agent install contract](../deploy/self-host/AGENT-INSTALL.md). The owner performs login and authorizes scopes; do not expose OTP or secrets to the Agent. B2 named business-command coverage is separate.

### Environment

| Variable | Purpose | Default |
| --- | --- | --- |
| `RUNORY_API_BASE` | Base URL of the Runory Cloud API | `http://localhost:3000` |
| `RUNORY_API_KEY` | API key sent as `Authorization: Bearer <key>`. When unset, requests are sent without auth (dev only — production returns 401). | unset |
| `RUNORY_WORKSPACE_ID` | Optional default workspace ID used when a tool does not supply one. An explicit `workspaceId` always takes precedence. | unset |

### Available tools

The v0.10.0 source interface registers **38 tools**, including five starter and technician operations and two typed first-job commands. Check the connected server's version and tool list: an older release bundle does not acquire these tools by reading this document. The tool names follow the operation-family convention — no `runory.*` prefix. Extension changes flow through the plan / preview / apply pipeline.

#### Installed capability and command discovery

| Tool | Operation |
| --- | --- |
| `workspace.capabilities` | Read exact installed Module/Pack versions and persisted Command Contracts, required Modules, resolved effect providers, actor restrictions and permission prerequisites. Requires workspace read access. |
| `record.commands` | Read the current command surface for one visible record, using its state, installed Contracts, caller actor type, write scope, membership and business permissions. Requires `objectKey` and `recordId`. |

Begin assembly with `workspace.capabilities`, then `workspace.inspect` / `object.inspect` and `pack.list`. Use the installed versions and extension points when proposing a configuration. The capability response has `schemaVersion: "1.0"` and explicit `limits`: it is discovery-only, and the current Contracts do **not** contain complete command input schemas. Missing or incompatible installed dependencies cause discovery to fail; ask the operator to repair them instead of inferring availability from the source catalog.

The `authorizationPrerequisites` flags are necessary conditions, not an execution permit. Record visibility/state, assignment, separation of duties and human approval are rechecked by the existing command runtime. `record.commands` lists declared record-surface actions; it does not cover every purpose-built command or add callable MCP tools. Use only tools actually advertised by the connected server. Do not invent arguments, convert discovered keys into a generic HTTP proxy, or use record CRUD to bypass governed transitions. Full named-action coverage and independent two-solution assembly remain separate acceptance work.

#### Quote and invoice operations

Check the connected tool list. The December 13 preview at `636149a` still reports version 0.9.0. Use a server and runtime that support the following operations together. All tools accept an optional `workspaceId`.

| Tool | Input | Result or next step |
| --- | --- | --- |
| `quote.next_step` | `quoteId` | Read the visible record, available transitions and any required human decision. |
| `quote.recalculate` | `quoteId`, `expectedVersion`, `idempotencyKey` | Recalculate the draft using stored lines and review totals. |
| `quote.submit_for_approval` | Same write fields, fresh key | Request review. Wait for authorized approval, delivery and the customer's decision. |
| `quote.convert_to_work_order` | Same write fields, fresh key | Convert only an accepted quote. Match both links in the read-back before dispatch. |
| `quote.inspect_document` | `quoteId`, `revision` | Inspect an audited revision, lines, watermark and totals in major currency units. |
| `invoice.inspect` | `invoiceId` | Read invoice status, order and balance in minor units with `invoice.read`. |

Use `aggregate_version` for a command and `revision_number` for document inspection. Obtain `workspace:read` for verification and `records:write` for commands, plus the applicable business permissions. Retry an uncertain write with identical inputs and key only. A missing read-back after success requires inspection. Never replace a human decision with a direct status edit.

#### First repair: triage and dispatch

| Tool | Required inputs, in addition to optional `workspaceId` | Optional inputs |
| --- | --- | --- |
| `work_order.triage` | `workOrderId`, positive integer `expectedVersion`, `idempotencyKey` | `priority` (`low`, `medium`, `high`, `urgent`), `companyId`, `contactId` |
| `work_order.create_visit` | `workOrderId`, positive integer `expectedVersion`, `idempotencyKey`, `technicianId`, `scheduledStart`, `scheduledEnd` | `title`, `notes` |

Both tools invoke the existing `POST /api/workspaces/[id]/commands/[commandType]` route. They preserve the authenticated API-key actor, `records:write` ceiling, active membership, record visibility and installed business permissions. Work Orders and supplied related records must be visible in the same workspace. Runtime authorization runs again on an idempotent replay; a previous success does not preserve revoked authority. The tools provide no actor override or generic command executor.

Use `workspace:read` as well as `records:write` for the complete operation and verification flow. The installed contracts currently require `work_order.triage` and `work_order.create`, respectively. The technician input is the **technician business record ID**, linked to an active dispatch resource. It is not a resource or user ID. Supply ISO 8601 timestamps with a timezone; the tool normalizes them to UTC and requires the end to be after the start. At least one active required Service Visit completion form with an active version must already be configured. Dispatch snapshots those requirements and atomically creates the Visit, assignment, reservation and work items.

For a first repair:

1. Discover the installed capabilities and inspect the Company, Service Site, Work Order and Technician schemas. Confirm dispatch resources and required completion forms are configured.
2. Use existing `record.create` for authorized customer/site context and a new Work Order. Read the created IDs and `aggregate_version` back. Generic Service Visit creation and direct lifecycle-field updates remain prohibited.
3. Inspect `record.commands`, then call `work_order.triage` with the current version and a retained unique idempotency key.
4. Read the current Work Order version, then call `work_order.create_visit` with a different retained key, an authorized technician and the intended time window.
5. Inspect the separate command receipt and read-back, and hand the resulting work to the assigned technician. Required form submission, review, customer publication and other human decisions are still separate actions.

Example dispatch input, using IDs and version read from the authorized workspace:

```json
{
  "workOrderId": "wo_example",
  "expectedVersion": 2,
  "idempotencyKey": "dispatch-93fb3d72-54b7-4b53-93c4-1b97e6b08342",
  "technicianId": "tech_example",
  "scheduledStart": "2026-12-15T10:00:00+08:00",
  "scheduledEnd": "2026-12-15T11:00:00+08:00",
  "title": "Repair visit",
  "notes": "Use the authorized service-site access instructions."
}
```

**Read the result accurately.** The tool returns `{ command, readBack }`. `command` is the runtime's persisted receipt, including its original aggregate/version and event/work-item IDs. `readBack.status: "verified"` means authorized follow-up reads obtained the current records; it does not freeze them or certify completed human work. Dispatch read-back correlates the exact returned domain-event ID, then reads that Visit and its current Planning reservation. `readBack.schedule.status` is the actual reservation lifecycle. An overlap can legitimately produce `tentative` / `conflict` while the Visit itself says `scheduled`; report that conflict for resolution. A `confirmed` reservation is not proof of customer acceptance, notification delivery, field completion or report publication.

Read-back is bounded to the latest 100 Work Order timeline entries and the authorized Planning page. An old receipt, hidden or missing record, denied read, truncated page that omits the reservation, or transport failure can produce `readBack.status: "unavailable"` after a successful command. Retain the receipt and inspect the Work Order and Planning; do not dispatch again merely to obtain verification. A write-only key can execute an authorized command but cannot perform these verification reads.

**Retain the retry identity.** Use a new key for each logical command (1–128 letters, digits, dots, underscores, colons or hyphens; first character must be alphanumeric). After a lost response or `COMMAND_OUTCOME_UNKNOWN`, retry with the same key, inputs and expected version. A successful identical retry returns the original receipt without duplicating its effects. Different inputs with the same key are rejected as `IDEMPOTENCY_KEY_REUSED`. For `VERSION_CONFLICT`, read the current record and reassess the intended action before issuing a new logical command; do not silently change the version and repeat a stale intent.

Existing generic `record.create` does **not** gain idempotency from these tools. If its response is ambiguous, inspect the records before attempting another creation. This source increment is covered by synthetic stdio → loopback HTTP → real route/runtime/SQLite integration, including a response dropped after commit, scope/visibility denials and tentative reservations. It does not establish independent Agent assembly, two real customer solutions, or complete business-command coverage.

#### Customer report handoff

| Tool | Operation |
|------|-----------|
| `field_handoff.inspect` | Read the work order's submitted field records and report status using an authorized workspace read key. |
| `field_handoff.prepare` | With records write scope and business permission, create or retrieve an internal draft for the chosen submission. The authenticated Owner reviews it on the work order and publishes it to existing authorized customer access. |

Customer-facing service reports require a human session to create or modify through generic record operations. An Agent can read authorized records and prepare an internal field handoff draft.

#### Workspace operations

| Tool | What it does |
| --- | --- |
| `workspace.list` | List workspaces accessible to the authenticated principal |
| `workspace.create` | Create a new workspace (optionally from a template) |
| `workspace.inspect` | Unified discovery: workspace metadata, installed packs, extensions, and the full object schema (objects, fields, views). **Call this before proposing any governed change.** |

#### Pack operations

| Tool | What it does |
| --- | --- |
| `pack.list` | List catalog Packs and visible workspace installations with version, demo status and update availability |
| `pack.install` | Install a pack by pack ID, optionally loading demo data in the same call |

#### Object / View inspection

| Tool | What it does |
| --- | --- |
| `object.inspect` | Inspect a single business object: definition, fields, views, and relations |
| `view.inspect` | Inspect the views defined for an object, including columns, filters, sections, and extension points |

#### Governed extension pipeline (plan / preview / apply / rollback)

`object.field.add` and `view.modify` are accomplished through this pipeline — they are not single-shot tools because every governed change must be previewable and auditable before it is committed.

| Tool | What it does |
| --- | --- |
| `extension.plan` | Validate an Extension Plan against module extension points. Returns `{ valid, errors }` |
| `extension.preview` | Preview the diff of a plan: added fields, affected views, view modifications (before/after), risk level |
| `extension.apply` | Apply a validated plan (creates field definitions, updates views, writes audit + rollback point). Requires `createdBy` |
| `extension.rollback` | Roll back the latest version of an extension. Requires `extensionId` and `rolledBy` |
| `extension.list` | List all extensions in a workspace with their current versions |

#### Workflow / Automation inspection

| Tool | What it does |
| --- | --- |
| `workflow.inspect` | List state-machine workflows (states and transitions), or fetch a single workflow by ID |
| `automation.inspect` | List event-triggered automations, or fetch a single automation by ID |

#### Operation history / Audit

| Tool | What it does |
| --- | --- |
| `agent_operation.history` | List the history of governed agent operations (extension applies and rollbacks) with actor, action, and timestamp |
| `audit.search` | Search by action, actor, entity type and page. Workspace administrators see the full audit trail. Members see event metadata for records they can currently read. |

#### Record CRUD

| Tool | What it does |
| --- | --- |
| `record.create` | Create a record in a workspace object |
| `record.list` | List records with optional pagination and search |
| `record.get` | Get a single record by ID |
| `record.update` | Update a record by ID |
| `record.delete` | Delete a record by ID |

## How plan / preview / apply / rollback works

The flow is identical to the in-product Customize page — MCP tools wrap the same `/agent/*` API routes.

```text
1. workspace.inspect          → understand current schema (objects, fields, views, extensions)
2. extension.plan             → validate the proposed plan ({ valid, errors })
3. extension.preview          → review the diff and risk level
4. extension.apply            → apply (writes audit + rollback point)
5. extension.list             → confirm the new extension version
6. agent_operation.history    → inspect the operation trail
7. audit.search               → inspect the event with an authorized administrator
```

### Extension Plan shape

The `plan` argument is a JSON string with this shape (supports both `customFields` and `viewModifications`):

```jsonc
{
  "name": "Add customer tier field",
  "description": "Tier dropdown on company",
  "targetModules": ["runory.company"],
  "riskLevel": "low",            // "low" | "medium" | "high"
  "customFields": [
    {
      "targetObject": "company",
      "fieldKey": "tier",
      "label": "Tier",
      "type": "select",          // text|email|phone|number|date|select|boolean
      "ownership": "workspace_extension",
      "required": false,
      "validation": {},
      "ui": { "listColumn": true, "slot": "company.default_list", "order": 10 }
    }
  ],
  "viewModifications": [
    {
      "targetObject": "company",
      "viewKey": "default_list",
      "modifications": {
        "reorderColumns": ["name", "tier"],
        "addFilters": [{ "field": "tier", "operator": "eq", "value": "enterprise" }],
        "addSection": { "title": "Segmentation", "fields": [{ "field": "tier" }] },
        "addAction": "export_segment",
        "pageSize": 50
      }
    }
  ]
}
```

`extension.apply` also requires a `createdBy` string (e.g. `"codex"`, `"trae"`, `"user@example.com"`). `extension.rollback` requires `extensionId` and `rolledBy`.

## How to run safe customization

1. **Inspect first.** Call `workspace.inspect` so the Agent knows the current objects, fields, and views before proposing anything.
2. **Plan before preview.** Submit the plan to `extension.plan` and confirm `valid: true`. Fix any `errors` before continuing.
3. **Preview before apply.** Call `extension.preview` and review the diff and risk level. High-risk changes require explicit human confirmation.
4. **Apply with an identity.** Pass a meaningful `createdBy` so audit attributes the change correctly.
5. **Verify.** Call `extension.list` and `agent_operation.history` to confirm the new version and the operation trail.
6. **Roll back if needed.** Call `extension.rollback` with the `extensionId` to revert.

## How to inspect operation results

- **Schema result:** `workspace.inspect` shows the new fields and modified views.
- **Extension versions:** `extension.list` shows each extension and its current version.
- **Operation trail:** `agent_operation.history` shows the structured history of agent applies and rollbacks.
- **Audit trail:** `audit.search` (filter by `action: extension.apply`) shows who applied what, when, and the rollback point.
- **In-product:** open `/w/[workspaceId]/audit` and `/w/[workspaceId]/customize` to see the same data in the UI.

## Connecting a client

A typical MCP client config points at the Runory MCP server with the Cloud API base and a workspace API key (create one at `/w/[workspaceId]/api-keys`):

```jsonc
{
  "mcpServers": {
    "runory": {
      "command": "pnpm",
      "args": ["--filter", "@runory/cloud", "mcp"],
      "env": {
        "RUNORY_API_BASE": "https://your-runory-cloud.example.com",
        "RUNORY_API_KEY": "rk_live_...",
        "RUNORY_WORKSPACE_ID": "ws_..."
      }
    }
  }
}
```

For local development, omit `RUNORY_API_KEY` (dev mode sends no auth header) and point `RUNORY_API_BASE` at `http://localhost:3000`.

## The Runory CLI

The CLI lives in `apps/cli` and is focused on module development, not workspace operation. It exposes `validate`, `test`, `build`, and `publish --channel internal`. See [SDK / Module Development](./sdk-module-development.md).

## Current limitations (honest)

- The v0.10.0 source interface includes typed Work Order triage and Visit dispatch alongside installed-capability discovery. The remaining discovered commands are not automatically callable tools, and this bounded slice is not independent assembly acceptance. Check the installed server's version and tools before use.
- The provided transport is stdio. A client needs compatible local process support or a separately verified integration; this does not establish a direct remote ChatGPT connection.
- The MCP server authenticates with a workspace API key (`RUNORY_API_KEY`). Without a key, it only works in local dev.
- API-key scopes limit every operation in addition to the creator's current role. Use `workspace:read` for discovery, `records:write` for business writes, and `extensions:manage` for Pack/Extension changes. `workspace.list` returns only the key's bound Workspace. Creating a Workspace and administering credentials/membership require a user session; a Workspace-scoped key cannot expand itself to account-wide access.
- `object.field.add` and `view.modify` are accomplished through the `extension.plan → extension.preview → extension.apply` pipeline. They are not single-shot tools because every governed change must be previewable and auditable.
- Rollback reverts the latest extension version; multi-step rollback chains are not yet first-class.

See [Release Notes](./release-notes.md) for the version roadmap.

### Field Service setup in an existing authorized workspace

1. Use `starter.plan` and `starter.readiness` with workspace admin access and `workspace:read`. Review the template, Pack, module versions and dependencies, permissions, install or reuse choices, completion bindings and technician links. Stop on plan blockers. A compatible plan does not imply permission to apply or readiness to book.
2. With owner approval, `workspace:read` and `extensions:manage`, use `starter.apply` with `id=small-business-field-service` and `version=1.0.0`. Retry in the same workspace. This installs the FSM Pack without sample records.
3. With `records:write` and the appropriate technician permission, use `technician.create_dispatchable` for a new profile or `technician.configure_dispatch` with the existing aggregateId and expectedVersion. Retain the same idempotencyKey on retry. Omit userId only for the authorized key owner. Missing execution permissions require a human administrator.
4. Check readiness again. A linked technician does not confirm availability. Verify the reservation after dispatch.

## Repair assembly examples

Use a private test workspace and synthetic data for each brief. These examples describe the v0.10.0 source server over stdio MCP. Check the actual release, client transport and tool schemas before proceeding. A missing tool is a reason to stop and report the gap. Do not substitute a demo Pack, create credentials for a member or use direct database writes.

### Review the common starter

An empty `pack.list` on a new Cloud workspace can mean the platform catalog is empty. Check `starter.plan` for the official starter and `workspace.capabilities` for installed versions. A `workspace_installation` row reports an existing installation without claiming a catalog release or upgrade. Self-hosted candidates require the bundled catalog and matching lock.

1. Record the exact release or source revision and workspace ID. Run `starter.plan` with the authorized workspace ID. The read-only HTTP equivalent is `GET /api/workspaces/{id}/field-starter/plan`.
2. Review `small-business-field-service@1.0.0`, `fsm-pack@1.2.0` and the 11 modules in dependency order. For example, `runory.work-order@1.1.0` depends on company, contact, service site, asset and technician. The Visit depends on the Work Order and Technician. Check the actual version and action on every returned row, including reused modules. Check the Pack's permission groups, form and template layout. A blocked plan can have incomplete rows. Resolve the listed blockers and preview again.
3. Show the owner the proposed changes and the limitations. Only after approval and with both setup scopes, call `starter.apply` with the returned template ID and version. The server rechecks compatibility. It does not reserve a version, grant a role or load demo data. Confirm the installed commands with `workspace.capabilities` and inspect `starter.readiness` for any remaining steps.
4. Inspect existing technician links. Prefer reusing the correct link. For a missing link on an existing profile use the versioned configure action. Only create a profile when one does not exist. Require the user's approval for all changes. Keep a separate idempotency key for each command.

### Owner does the repair

Use the authorized owner's identity and omit `userId` on `technician.create_dispatchable`. Confirm the returned technician and active resource match the owner. No invitation is needed. Use this path only when the owner will actually take the job.

### Dispatcher schedules a field technician

Have the owner verify two existing members and the Pack's Dispatcher and Field Technician groups in Access. Use the approved field member's explicit `userId` for the technician link. The technician needs write access, execution, assignment response and form editing and submission permissions. The dispatcher works in their own session.

For an optional field, inspect the Work Order extension points and existing fields. Pass the following JSON serialized as the `plan` string to `extension.plan`. Require `valid: true`, then show the owner the `extension.preview` diff. Only after approval call `extension.apply` with the same plan and a truthful `createdBy` label. Verify the version with `extension.list` and the field with `object.inspect`. Reuse a matching field on repeat runs. Never repurpose a reserved key such as `status`.

```json
{
  "name": "Dispatcher access notes",
  "targetModules": ["runory.work-order"],
  "riskLevel": "low",
  "customFields": [{
    "targetObject": "work_order",
    "fieldKey": "access_notes",
    "label": "Access notes",
    "type": "text",
    "ownership": "workspace_extension",
    "ui": { "slot": "work_order.form.basic_fields.after" }
  }]
}
```

### Verify one appointment

With authorized record access, create or reuse a synthetic customer (`company`), contact and service site. Link their identifiers to a Work Order for a kitchen sink leak. For the dispatcher brief, include a harmless note such as “Use side entrance”. Use the form slot to show the notes in desktop and mobile Work Order details. Keep sensitive access codes out of these notes.

Read the Work Order version and available actions. For the owner brief use `work_order.triage`, then `work_order.create_visit` with the new version, technician ID and agreed start and end with time zone. For the team brief hand both actions to the dispatcher. After a lost command response, retry only with identical inputs and the same key. After a version conflict, inspect current state before making a new decision.

Read back the Work Order, Visit and linked reservation. Confirm one scheduled visit with a confirmed reservation before reporting a booking. Escalate a tentative slot or unavailable read-back. Check that the field member can see the assigned work and notes but cannot dispatch. Record IDs, timing, failed attempts, manual steps and unsupported operations. These examples do not certify a hosted deployment, an independent Agent client or installed-device PWA behavior.
