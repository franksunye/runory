# Reusable Demo Environment

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `operations` |
| Applies to | Dedicated synthetic Demo deployments |
| Owner | Product / Engineering |
| Last reviewed | 2026-12-12 |
| Supersedes | — |
| Superseded by | — |

This runbook supports [Operations Runbooks](runbooks.md) and implements the fixed Demo identity request in [issue #19](https://github.com/franksunye/runory/issues/19). It provides reusable product-review identities without a personal email login. It does not certify production mail delivery or live phone/payment providers. The [Live Product Experience Plan](../product/live-product-experience-plan.md) remains the broader proposed public-demo initiative.

## Product and identity boundary

The Demo runs the same product code with its own database, private attachment store and signing keys. Its records and identities are synthetic. Do not attach the existing production database or copy its environment wholesale: the existing Runory Preview and Production environments share a database and therefore are not a Demo isolation boundary.

| Fixed role | Product use |
| --- | --- |
| Demo Owner | Browse the service flow, review field evidence and publish a synthetic customer handoff |
| Demo Dispatcher | Review calls, save human follow-ups and arrange Visits |
| Demo Technician | Open assigned Visits and submit field work |
| Demo Viewer | Browse the permitted records and verify read-only denial |

The maintained demonstration is **Acme Service Co.**, a fictional maintenance and repair business. Its people are Alex Morgan (Owner), Lisa Wang (Dispatcher), David Park (Technician) and Nora Wells (Viewer). The persistent Demo banner identifies the synthetic environment; ordinary names, customers and job descriptions make the business understandable without repeating test labels in every record.

After the empty-database, instance/lease and identity checks, initial provisioning declares the Demo's explicit `demo-service-deliverable` form and required completion binding **before** installing Packs. The normal Pack installer preserves this alternate required form. Its sample-history policy keeps photos optional and invents no uploads or customer signatures; the maintained FSM default for ordinary Workspaces still requires its configured condition/result photo.

Demo completion requires exactly one active required binding and exactly one matching Visit requirement/Work Item, using the Visit's immutable form version. Base, showcase and ongoing-history fixtures share this check. Interrupted provisioning reuses the declared definition, version, binding and existing snapshots. A previously inconsistent fixture with extra requirements fails explicitly; provisioning does not remove, deactivate or filter those requirements away.

The role selector is at `/demo`, reached from [demo.getrunory.com](https://demo.getrunory.com). It creates a normal, one-hour application session for a predefined synthetic identity. The Owner starts at an existing customer handoff (or the work-order list if none exists); Dispatcher starts at calls, Technician at My Work and Viewer at customers. Destinations are selected by the server from the validated Workspace. Business requests still use the usual membership, RBAC, audit and governed commands. It does not issue a platform-administrator identity, expose a permanent Owner cookie, or convert an Agent API key into an Owner session. The existing development bootstrap and Persona switcher remain local-development-only.

The four synthetic portraits are committed product assets, served through the normal image optimizer. On a normal Demo session POST, the same validated transaction fills a missing avatar and replaces only an exact legacy fixture display name. Custom names and avatars are retained. Profile completion, audit and session creation commit together; GET metadata and ready provisioning remain read-only. Ordinary Cloud identities are not changed.

The four additional schedule-only technicians (Mia Torres, Owen Clarke, Elena Rossi and Marcus Reed) also have committed fictional portraits. A shared read-only resolver adds them to the authorized Planning and technician record responses only after validating the dedicated Demo instance, Workspace, ready showcase receipt and persisted fixture/resource binding. It does not match people by display name, create login accounts or write profile data. Existing user or record avatars take precedence. Calendar headers, Resource views, appointment details and technician details consume the same resolved portrait; ordinary Cloud records keep their existing avatar behavior.

The Demo is an access-controlled shared demonstration. Anyone granted access to the protected Demo deployment may select its listed roles, including its synthetic Owner. This is intentional for product review; it is not a model for granting authority in a customer organization. A persistent banner identifies the Demo on product pages.

## Hosting and access

Use a separate Vercel project with **Vercel Authentication protection on all deployments**, including its production alias. Keep that protection enabled. Operators with existing Vercel authorization can request a temporary protected-deployment share link through the Vercel connector, then enter `/demo` and select the role required by the review. The share link is an access credential; do not put it in source control or permanent public documentation.

This lets browser reviews and screenshots continue without the founder's Runory email or OTP. Do not confuse the hosting access grant with an actual person's production Owner membership. Protocol-level Agent acceptance continues to use scoped API keys in disposable test fixtures; a hosted MCP client also needs an explicitly configured hosting-access path. Do not claim that a Cloud deployment automatically upgrades existing MCP adapters.

## Provision a dedicated instance

1. Create a dedicated Vercel project from the same repository. Use Node 24, root directory `apps/cloud`, and allow source files outside that root. Keep Git deployment disabled until the candidate has passed the required release checks.
2. Connect a **new, empty** Turso/libSQL database only to this project. The native Turso integration can inject `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`; the application supports these as a paired fallback to `LIBSQL_URL` and `LIBSQL_AUTH_TOKEN`. Never mix a URL from one pair with a token from the other.
3. Create a dedicated private Blob store and connect its credentials to the Demo project. Set its own `BLOB_STORE_ID` and `RUNORY_ATTACHMENT_STORAGE=vercel-blob`.
4. Configure `RUNORY_DEMO_ENABLED=true`, a stable `RUNORY_DEMO_INSTANCE_ID`, and `RUNORY_DEMO_PROJECT_ID` equal to the dedicated project ID. Both that value and Vercel's actual project identity must match the reviewed `DEMO_PROJECT_ID` binding in the source; a flag alone is insufficient. Expose Vercel's system environment variables and set `NODE_ENV=production` for this hosted build, since provisioning runs before the Next.js command. Use the pinned pnpm 10 installer, which [retains build dependencies](https://vercel.com/docs/deployments/troubleshoot-a-build). Set `PLATFORM_DEPLOYMENT_MODE=cloud`, `PLATFORM_DEV_BOOTSTRAP=false`, and `PLATFORM_OTP_RETURN_DEV_CODE=false`, and leave trusted-identity headers disabled.
5. Set a dedicated `CUSTOMER_ACCESS_SESSION_SECRET`, the actual Demo URL in `NEXT_PUBLIC_APP_URL`, and `RUNORY_RELEASE_BACKUP_REQUIRED=1`. Do not connect real mail, phone, payment, push or other external-delivery credentials. Do not set platform-administrator email allowlists.
6. Build the verified candidate with automatic domain assignment disabled. The order is `provision-demo → release-backup → showcase-demo → next build`. With Demo disabled, both Demo steps skip before connecting, so ordinary Cloud still backs up before application initialization. A ready Demo only validates its existing marker and identities before that backup. A new, explicitly isolated Demo initializes its synthetic fixture first, then must pass the same required backup gate; an empty database is never certified as an application backup. The optional Acme sample expansion described below runs only after that backup succeeds. Verify the resulting fixture and role sessions before assigning the protected Demo alias.

The explicit provision command, with the same controlled environment, is:

```bash
corepack pnpm --filter @runory/cloud demo:provision
```

With Demo disabled, provisioning reports `SKIPPED` without opening a database. A first provision accepts only an empty database and writes a bound `runory_demo_instance` marker before installing the synthetic fixture. An unmarked non-empty database or a mismatched marker is refused without mutation. The marker records the instance, project, fixed Workspace, role identities and readiness; normal Demo entry requires `status=ready`.

Provisioning is repeatable for the matching instance and does not clear a ready demonstration or recreate it on each login. Keep ordinary Demo review state separate from destructive acceptance: use fresh disposable databases with the same fixture for repeatable tests. This release does not add an automatic production reset or a general-purpose database-wipe endpoint.

If first-time initialization succeeds and the subsequent backup fails, the synthetic database remains ready, but the build chain stops before Next.js and no new deployment is published. Retry the same candidate: provisioning should report `ALREADY_READY`, then retry the required backup. Do not clear the database or seed it again to recover a backup failure.

A non-empty provisioning lease always reports `BUSY`; it is never automatically taken over, even after its recorded deadline. Ordinary errors release the lease and allow a retry. If a process was forcibly stopped, first confirm every provisioning build for this dedicated project has ended. An operator may then inspect the matching project/instance marker in the dedicated database and, only while its status is `provisioning`, explicitly clear `provision_lease` and `provision_lease_until` before rebuilding the same candidate. Do not delete the marker, identities or business data, and do not change a ready instance.

The no-write marker check covers the Demo session endpoints and the build provisioner. It is not a global guard around every existing product endpoint: ordinary product APIs still use normal application initialization. Keep the database connection isolated and require the successful build gate before exposing a deployment. Turning off the Demo flag closes new Demo entry; it does not revoke existing sessions. To end access immediately, close hosting access and revoke the relevant sessions. Ordinary session-cache propagation can take up to 30 seconds.

## Acme sample business expansion

Set `RUNORY_DEMO_SHOWCASE_VERSION=acme-service-v1` for the original sample-business expansion, or `acme-operations-v2` for the connected multiweek operating experience and bounded daily maintenance. Both are restricted to the dedicated Demo. The build runs missing stages in order and retains the original ready v1 receipt and fixed sample date. Neither version resets existing records or re-runs a ready population stage.

The expansion adds related customers, contacts, service sites, equipment, technician schedules, calls, work orders, field submissions, customer handoffs, quotes and unpaid invoices. Business actions use the existing record and command services. The extra scheduling resources do not receive login accounts. Lifecycle states come from real commands; sample transcripts and synthetic business records do not establish real phone calls, external calendar reservations, paid invoices or Agent execution.

The build wrapper first checks the dedicated project configuration, the ready instance marker and all four persisted identities. It repeats the identity and marker checks within a write transaction before creating or updating the separate `runory_demo_showcase` receipt. The receipt binds the version, instance and Workspace, stores a fixed sample date and final counts, and uses an exclusive lease with **no automatic takeover**. A ready receipt returns `ALREADY_READY` without calling the population function. A normal failure releases its own lease and preserves partial records for an idempotent retry. After a hard interruption, first confirm that every earlier build for the dedicated project has ended. An operator may then move only the exact matching version/instance/Workspace receipt from `running` to `pending` and set its lease to `NULL`; clearing the lease alone is insufficient. Do not clear the original instance marker or rerun initial provisioning to repair an expansion.

The internal `runory_demo_showcase_records` table binds stable fixture keys to actual business record IDs. Creating a business record and its binding is one transaction, so retries retain edits to names, domains, addresses and phone numbers. A deleted bound record is not silently recreated. Preserve both the receipt and record bindings when recovering an interrupted expansion.

Existing user edits and original record IDs are retained. Cosmetic cleanup is restricted to recognized original fixture records and exact legacy values, using the normal record services. It never advances an existing job status, moves an existing appointment, or rewrites submitted evidence. The sample date is also returned by read-only Demo metadata; Planning opens that date when no explicit date link or user interaction takes precedence. Browsing a later day does not cause the server to move the stored sample appointments.

The optional standalone command includes the required backup before expansion:

```bash
corepack pnpm --filter @runory/cloud demo:showcase
```

Keep `RUNORY_RELEASE_BACKUP_REQUIRED=1` for the hosted Demo. Ordinary Cloud skips the expansion without opening a connection. Disabling the version flag stops future attempts but does not delete added data. Counts and the exact deployed SHA are release evidence recorded in [issue #21](https://github.com/franksunye/runory/issues/21); they are not recomputed or overwritten on every login.

### Multiweek operation and daily freshness (v2)

The v2 build imports a connected 90-day operating history and future Visits through day 16. It adds 22 fictional customers with contacts/sites/equipment, 12 Products/Services, two USD Price Books, approximately 30 Deals, 20–24 historical completed Quote-to-Work-Order chains, three current proposals with 30-day validity, about 90 Service Tasks, and synthetic call follow-ups. There are at most **190 new Visits** (approximately 210 including the existing v1 examples), with varied 60–120-minute windows, lighter Saturdays, quiet Sundays, and different weekly workloads. Old tasks and jobs are completed; old opportunities include won and lost outcomes. Only the current proposal remains awaiting approval. Initial counts depend on the weekdays around the first v2 build and are recorded as release evidence in [issue #23](https://github.com/franksunye/runory/issues/23).

Only newly created v2 records receive original business dates. Each atomic fixture unit captures a high-water mark before creation; its private importer may update only new rows above that mark and only explicitly allowed creation/update/completion/issue date columns. The separate, private `runory_demo_import_history` ledger retains those source dates and the **actual import timestamp**. It is not a business object or a general-purpose historical-write API. Original customer dates precede their opportunities, Quotes, Work Orders, Visits and invoices. Pending future Visits were booked on varied recent dates. All v1 rows, user edits and earlier bound units remain unchanged, including their original import-time timestamps; those legacy rows can still contribute a real initial-day spike to creation charts.

Historical completion uses the existing Owner supervision path: Alex records imported synthetic evidence, completes the required deliverable and completes the Visit/Work Order through normal commands. Historical Quotes use the actual approval work item, recorded acceptance and conversion commands, so old approvals do not remain stranded in My Work. The v2 build adds only the fixed Demo Owner to the installed `sales_manager` candidate group through the normal assignment service and a current system audit entry; tenant roles, the other three identities and ordinary Cloud are unchanged. A one-time binding preserves a later intentional removal of that assignment. No candidate rule or self-approval restriction is weakened.

Command, event, approval, submitted-evidence and report-preparation timestamps remain the actual execution time. Record notes explain that business dates belong to imported synthetic history. Extra technicians remain schedule-only resources; no accounts, past real human/Agent actions, customer signatures, paid invoices, live calls or published customer reports are fabricated. Historical invoices are unpaid; current/future source records and submitted evidence are never moved by a later refresh.

Only the backed-up v2 build prepares `runory_demo_operating_window` and the private import ledger/index. It records the first v2 business date, the last completed maintenance date, lease/target date and sanitized attempt status. Runtime entry does no DDL or provisioning. The first authenticated visit to a desktop or mobile Demo Workspace checks freshness and may request the current **Asia/Shanghai** business day through `POST /api/demo/refresh`. The route verifies the fixed role session and matching Workspace, then schedules the bounded worker with `after()`; the session-creation POST does not wait for maintenance. No recurring timer or cron scans the database.

A successful daily batch creates at most five missing Visits: two current-day service examples, one scheduled Visit for the current day, and future Visits at seven and 14 days. A service example is completed only after its sampled service window has elapsed; earlier entry leaves that example scheduled. Future initial fixtures use slots 2–4, while the daily completion examples use slots 0–1, so an initial future booking cannot silently consume a later completion sample. A previously reviewed or scheduled record is never automatically advanced.

The batch also creates at most two tasks and one synthetic call/follow-up. One customer/contact/site/equipment set may be added per half-month, and one connected Deal/Quote with two lines per calendar week. Stable business keys enforce those limits across retries and concurrent entry. In total a daily batch adds **at most 22 business rows**, plus the bounded command/audit/evidence records of those units. A long absence processes only the current day/week/half-month; it does not replay missed periods or re-import 90 days. There are no automatic emails, payments, deletions, status resets or rescheduling of a reviewed record.

Deleted or missing original v1 customers, sites, assets and technician rows are skipped, as are inactive or off-duty dispatch resources; their immutable instance/Workspace bindings are still validated. If no usable customer or technician remains, maintenance records `NO_SAMPLE_RESOURCES`, releases its lease and defers without creating replacements or unrelated business rows. Restoring a usable resource through the normal product flow permits a later retry.

The controller checks the dedicated project, ready instance, four fixed identities and ready v2 receipt before opening the business runtime. Each whole business unit, its lifecycle commands and its stable binding share a transaction. Every unit rechecks its identity and lease. A concurrent first entry reports `BUSY`; a successful day reports `CURRENT` without a population call. A failed batch preserves committed units for retry, and a deleted bound record remains deleted. The five-minute runtime lease can expire, but an old worker cannot commit another unit after a new worker takes over. Build-stage leases retain the stricter no-takeover rule described above.

Demo metadata exposes the last completed operating date and maintenance state so Planning can follow a populated day while an asynchronous refresh is still running. The banner polls only a pending first-entry refresh, up to 24 five-second waits, and checks again on a later window focus after at least 60 seconds. Completion revalidates cached data without clearing it or reloading an open editor. The role session succeeds independently of a maintenance failure. For diagnostics, inspect `last_attempted_at`, `last_error_code`, `last_added_visits` and `completed_at`; error codes contain no provider credentials. Disabling the v2 opt-in stops future maintenance while preserving all sample and reviewed records.

## Acceptance and operation

- Verify disabled mode and wrong project/instance/database markers refuse the entry before application migrations.
- Verify each role receives a short-lived HttpOnly session and its actual business permissions; technicians see only their assigned work and Viewer cannot mutate records.
- Verify role switching, expiry and session revocation, and rejection of arbitrary identity/Workspace inputs and API-key-to-Owner conversion.
- Walk the call, dispatch, mobile field and Owner handoff surfaces on desktop and mobile using synthetic data only.
- Check the Demo banner, protected hosting entry, private attachment configuration and absence of external-delivery credentials.
- Record source SHA, fixture outcome, role acceptance and hosted readiness in issue #19. A project or storage resource existing is not proof that the Demo has been deployed or accepted.

Fixed Demo acceptance replaces the need for a personal account in routine product reviews. Production email delivery, actual customer onboarding and live-provider callbacks remain separately named checks in the [release operations checklist](release-hardening-2026-11-24.md).
