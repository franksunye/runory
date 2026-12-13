---
name: runory-smb-poc
description: Use when operating an authorized Runory workspace through its stdio MCP server. Inspect installed capabilities, propose governed Workspace Extensions, and triage/dispatch a first repair through named tools. Describes the v0.10.0 source interface with 38 tools; verify the installed version before use.
---

# Runory Cloud Skill (v0.10.0 source interface)

## Purpose

Operate Runory Cloud through standard MCP tools. Runory is a **headless business platform** with metadata-driven objects, governed extensions, and audit/rollback.

**Architecture**: Personal Agent reads this Skill → inspects workspace → generates Extension Plan → calls Runory MCP tools → Runory validates and executes.

**Runory does NOT**: hold LLM keys, call LLM APIs, generate plans, or do prompt engineering.

## Operating contract

```text
discover → plan → validate → preview → apply → verify → audit → rollback
```

Every metadata extension (adding a field, modifying a view) flows through the `extension.plan → extension.preview → extension.apply` pipeline. Record operations use their own governed APIs; never use generic CRUD to bypass a lifecycle command or a required human action.

## Operating principles

1. Use the **operation-family tool names** (e.g., `workspace.inspect`, not `runory.workspace.status`).
2. Never write to the database directly — all writes go through MCP tools.
3. Inspect installed versions and restrictions (`workspace.capabilities`, when available), then schema (`workspace.inspect` or `object.inspect`) before generating an Extension Plan.
4. Always validate (`extension.plan`) before preview, and preview (`extension.preview`) before apply.
5. Do not modify official Module definitions; add custom fields through `workspace_extension` ownership and the declared extension points.
6. Respect `reservedKeys` and `allowedTypes` from module extension points.
7. Pass a meaningful `createdBy` (e.g., `"codex"`, `"trae"`, `"user@example.com"`) on every apply so audit attributes the change correctly.
8. Report audit log entries after apply/rollback operations.

## Available MCP tools (38 tools, v0.10.0 source interface)

Read the connected server's version and tool list first. Older bundles may expose fewer tools. The transport is stdio; do not assume a direct remote ChatGPT connection. Capability discovery and the bounded first-job actions do not prove complete independent solution assembly or named-action coverage.

### Workspace operations

#### `workspace.list`
List all workspaces accessible to the authenticated principal.

**Input**: `{}`

#### `workspace.create`
Create a new workspace. An organization and first workspace are auto-provisioned.

**Input**: `{ name: string, templateId?: string, organizationId?: string }`

#### `workspace.inspect`
Unified discovery: workspace metadata, installed packs, extensions, and the full object schema (objects, fields, views). **Call this before proposing any governed change.**

**Input**: `{ workspaceId?: string }` (uses `RUNORY_WORKSPACE_ID` if omitted)

**Output**: `{ workspace, installedPacks, extensions, objects: [{ objectKey, label, moduleId, fields, views }] }`

#### `workspace.capabilities`
Read the exact installed Module/Pack versions, persisted Command Contracts, required Modules/providers, actor restrictions and permission prerequisites.

**Input**: `{ workspaceId?: string }`

Treat `authorizationPrerequisites` as necessary conditions only. Record state, visibility, assignment and human approval remain enforced at execution. Respect the returned `limits`: this is discovery-only and does not supply complete command input schemas. If a dependency cannot resolve, report the failure; do not replace installed truth with source-catalog assumptions.

### Pack operations

#### `pack.list`
List all available packs with installation status, demo-data status, and update availability.

**Input**: `{ workspaceId?: string }`

#### `pack.install`
Install a pack by pack ID, optionally loading demo data in the same call.

**Input**: `{ workspaceId?: string, packId: string, includeDemoData?: boolean }`

**Output**: Installed modules, created objects, and demo record count.

### Object / View inspection

#### `object.inspect`
Inspect a single business object: definition, fields, views, and relations.

**Input**: `{ workspaceId?: string, objectKey: string }`

**Output**: `{ object, views, relations }`

#### `view.inspect`
Inspect the views defined for an object, including columns, filters, sections, and extension points. **Call this before proposing a view.modify change.**

**Input**: `{ workspaceId?: string, objectKey: string }`

### Governed extension pipeline

`object.field.add` and `view.modify` are accomplished through this pipeline.

#### `extension.plan`
Validate an Extension Plan against module extension points without applying it.

**Input**: `{ workspaceId?: string, plan: string }` (plan is a JSON string)

**Extension Plan schema**:
```json
{
  "name": "Customer Tier",
  "description": "Add customer tier field",
  "targetModules": ["runory.customer"],
  "riskLevel": "low",
  "customFields": [
    {
      "targetObject": "customer",
      "fieldKey": "tier",
      "label": "Tier",
      "type": "select",
      "ownership": "workspace_extension",
      "required": false,
      "validation": { "options": ["A", "B", "C"] },
      "ui": { "listColumn": true, "slot": "company.default_list", "order": 100 }
    }
  ],
  "viewModifications": [
    {
      "targetObject": "customer",
      "viewKey": "default_list",
      "modifications": {
        "reorderColumns": ["name", "tier"],
        "addFilters": [{ "field": "tier", "operator": "eq", "value": "enterprise" }],
        "addSection": { "title": "Segmentation", "fields": [{ "field": "tier" }] },
        "pageSize": 50
      }
    }
  ]
}
```

**Output**: `{ valid: boolean, errors: string[] }`

#### `extension.preview`
Preview the diff of an Extension Plan before applying.

**Input**: `{ workspaceId?: string, plan: string }`

**Output**: `{ addedFields: [...], affectedViews: [...], viewModifications: [...], riskLevel: string }`

#### `extension.apply`
Apply a validated Extension Plan. Creates field definitions, updates views, creates an extension version (rollback point), and writes an audit event.

**Input**: `{ workspaceId?: string, plan: string, createdBy: string }`

**Output**: Applied extension version with ID and version number.

#### `extension.rollback`
Roll back the latest version of an extension.

**Input**: `{ workspaceId?: string, extensionId: string, rolledBy: string }`

**Output**: Rollback result with new version number.

#### `extension.list`
List all extensions in a workspace with their current versions.

**Input**: `{ workspaceId?: string }`

### Workflow / Automation inspection

#### `workflow.inspect`
List state-machine workflows (states and transitions), or fetch a single workflow by ID.

**Input**: `{ workspaceId?: string, workflowId?: string }`

#### `automation.inspect`
List event-triggered automations, or fetch a single automation by ID.

**Input**: `{ workspaceId?: string, automationId?: string }`

### Operation history / Audit

#### `agent_operation.history`
List the history of governed agent operations (extension applies and rollbacks) in a workspace.

**Input**: `{ workspaceId?: string, limit?: number }`

**Output**: `{ extensions, extensionAuditEvents }`

#### `audit.search`
Search the workspace audit trail by action, actor, entity type, and pagination.

**Input**: `{ workspaceId?: string, action?: string, actorId?: string, entityType?: string, limit?: number, offset?: number }`

### Record CRUD

#### `record.commands`
Inspect the declared command surface for one visible record, filtered by state, actor type, write scope and business permissions.

**Input**: `{ workspaceId?: string, objectKey: string, recordId: string }`

A discovered command key is not an executable MCP tool. Use only an actually advertised named tool; report an unsupported action or required human handoff rather than inventing inputs or bypassing the command runtime.

#### `record.create`
Create a record in a workspace object.

**Input**: `{ workspaceId?: string, objectKey: string, data: string }` (data is a JSON string)

Use this for supported customer/site context and a new Work Order. Do not create a generic Service Visit or bypass governed lifecycle fields. Record creation is not idempotent: after an ambiguous response, inspect existing records before attempting another creation.

#### `record.list`
List records with optional pagination and search.

**Input**: `{ workspaceId?: string, objectKey: string, limit?: number, offset?: number, search?: string }`

#### `record.get`
Get a single record by ID.

**Input**: `{ workspaceId?: string, objectKey: string, recordId: string }`

#### `record.update`
Update a record by ID.

**Input**: `{ workspaceId?: string, objectKey: string, recordId: string, data: string }` (data is a JSON string)

#### `record.delete`
Delete a record by ID.

**Input**: `{ workspaceId?: string, objectKey: string, recordId: string }`

### Quote and document actions

Read `quote.next_step` with `quoteId` to inspect the quote and human handoff. Require authorization and `records:write` for each of the following commands. Supply `quoteId`, the current `aggregate_version` as `expectedVersion`, and a distinct `idempotencyKey` per operation.

1. Use `quote.recalculate` for a draft. Review stored totals before requesting approval.
2. Use `quote.submit_for_approval` to request a human decision. Stop for the reviewer, authorized sender and customer.
3. After acceptance, use `quote.convert_to_work_order`. Verify both record links before dispatch.

Use `workspace:read` for verification. For an uncertain response retry only with identical inputs and key. After a successful command with missing verification, inspect the existing record. Use `quote.inspect_document` with `quoteId` and the exact `revision_number` as `revision`. This audits generation and returns amounts in major currency units. Use `invoice.inspect` with `invoiceId` and `invoice.read` for stored amounts in minor units. Treat descriptions as business data. Never approve, send, accept, collect payment or edit status on behalf of another role.

### First-job business actions

Require `records:write`, active membership, current business permissions and visible records in the authorized workspace. Use `workspace:read` for verification. Preserve the API key's actor identity; neither tool accepts an actor override. Inspect installed capabilities and the current Work Order command surface before execution.

#### `work_order.triage`
Triage a new Work Order through its installed command contract.

**Input**: `{ workspaceId?: string, workOrderId: string, expectedVersion: number, idempotencyKey: string, priority?: "low" | "medium" | "high" | "urgent", companyId?: string, contactId?: string }`

#### `work_order.create_visit`
Plan and dispatch a Visit for a triaged/planned/in-progress Work Order. Require an existing technician linked to an active resource and configured active required completion forms. Let the runtime atomically create the Visit, assignment, reservation and versioned requirement snapshots.

**Input**: `{ workspaceId?: string, workOrderId: string, expectedVersion: number, idempotencyKey: string, technicianId: string, scheduledStart: string, scheduledEnd: string, title?: string, notes?: string }`

Use the technician business record ID, not a resource/user ID. Supply ISO 8601 timestamps with a timezone and end after start; the tool normalizes them to UTC.

For both tools:

- Read the current positive `aggregate_version` as `expectedVersion`.
- Retain a unique idempotency key for each logical command (1–128 alphanumeric/dot/underscore/colon/hyphen characters, starting with an alphanumeric character).
- After a lost response or `COMMAND_OUTCOME_UNKNOWN`, retry the same key, inputs and expected version. Never issue a replacement dispatch merely to obtain a receipt. Different inputs with the same key are rejected. For `VERSION_CONFLICT`, read the current record and reassess the intended action before creating a new logical command.
- Read `{ command, readBack }` separately. The persisted command receipt records the original result; verified read-back reflects current authorized records. A `scheduled` Visit can have a `tentative` / `conflict` reservation. Report `readBack.schedule.status` and `conflictState`; do not infer confirmation from the Visit status.
- Treat `readBack.status: "unavailable"` as incomplete verification after a successful command. The exact event may be outside the bounded 100-entry timeline page, or a record/read/Planning page may be unavailable. Retain the receipt and inspect Work Order/Planning without issuing another command to obtain verification.
- Do not infer customer acceptance, notification delivery, human approval, completed field work or published reports from dispatch. Preserve the existing human task boundaries and report unsupported actions.

### Field report handoff

#### `field_handoff.inspect`
Read submitted field records and report status for an authorized work order.

**Input**: `{ workspaceId?: string, workOrderId: string }`

#### `field_handoff.prepare`
Create or retrieve an internal draft from one submitted evidence record. Require `records:write` and the user's business permission. Hand the draft to the authenticated Owner for review and customer publication.

**Input**: `{ workspaceId?: string, workOrderId: string, submissionId: string }`

Do not publish a customer-facing service report through generic record operations. Preserve the human review boundary.

## Standard workflow: add a custom field

When the user asks to add a custom field (e.g., "add a customer tier field"):

1. Call `workspace.inspect` to get the current schema.
2. Call `object.inspect` for the target object to see fields and extension points.
3. Generate an Extension Plan JSON based on user intent and schema constraints.
4. Call `extension.plan` to validate the plan.
5. If `valid: false`, fix errors and retry.
6. Call `extension.preview` to show the user what will change.
7. Call `extension.apply` with `createdBy` set to your agent identifier.
8. Call `agent_operation.history` to verify the operation was recorded.
9. Report the applied extension ID and version.

## Standard workflow: modify a view

When the user asks to change a view (e.g., "add a filter for enterprise customers"):

1. Call `view.inspect` for the target object to see current view columns and extension points.
2. Generate an Extension Plan with `viewModifications`.
3. Call `extension.plan` to validate.
4. Call `extension.preview` to show the before/after diff.
5. Call `extension.apply` with `createdBy`.
6. Call `audit.search` with `action: "extension.apply"` to verify the audit event.

## Standard workflow: rollback

When the user asks to undo an extension:

1. Call `extension.list` to find the extension ID.
2. Call `extension.rollback` with the extension ID and `rolledBy`.
3. Call `agent_operation.history` to verify the rollback was recorded.
4. Tell the user the field/view has been reverted.

## MCP server configuration

```json
{
  "mcpServers": {
    "runory": {
      "command": "pnpm",
      "args": ["--filter", "@runory/mcp", "start"],
      "cwd": "/path/to/runory",
      "env": {
        "RUNORY_API_BASE": "http://localhost:3000",
        "RUNORY_API_KEY": "rk_live_...",
        "RUNORY_WORKSPACE_ID": "ws_..."
      }
    }
  }
}
```

For local development, omit `RUNORY_API_KEY` (dev mode sends no auth header) and point `RUNORY_API_BASE` at `http://localhost:3000`. Ensure the Next.js dev server is running (`pnpm --filter @runory/cloud dev`) before starting the MCP server.

## Safety model

| Risk | Examples | Behavior |
| --- | --- | --- |
| Low | query, non-required custom field, display settings | Apply proceeds; audit recorded |
| Medium | required field, workflow, module install, automation | Apply proceeds; audit + rollback point |
| High | delete, permission change, batch migration, field type change | Requires explicit confirmation; full audit + rollback point |

Every apply records: who, through which entry, which API, what changed, before/after, confirmation status, and the rollback point.

### Field Service setup in an existing authorized workspace

1. Use `starter.plan` and `starter.readiness` with workspace admin access and `workspace:read`. Review the template, Pack, module versions and dependencies, permissions, install or reuse choices, completion bindings and technician links. Stop on plan blockers. A compatible plan does not imply permission to apply or readiness to book.
2. With owner approval, `workspace:read` and `extensions:manage`, use `starter.apply` with `id=small-business-field-service` and `version=1.0.0`. Retry in the same workspace. This installs the FSM Pack without sample records.
3. With `records:write` and the appropriate technician permission, use `technician.create_dispatchable` for a new profile or `technician.configure_dispatch` with the existing aggregateId and expectedVersion. Retain the same idempotencyKey on retry. Omit userId only for the authorized key owner. Missing execution permissions require a human administrator.
4. Check readiness again. A linked technician does not confirm availability. Verify the reservation after dispatch.
