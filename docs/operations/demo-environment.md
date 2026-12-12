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

The role selector is at `/demo`, reached from [demo.getrunory.com](https://demo.getrunory.com). It creates a normal, one-hour application session for a predefined synthetic identity. The Owner starts at an existing customer handoff (or the work-order list if none exists); Dispatcher starts at calls, Technician at My Work and Viewer at customers. Destinations are selected by the server from the validated Workspace. Business requests still use the usual membership, RBAC, audit and governed commands. It does not issue a platform-administrator identity, expose a permanent Owner cookie, or convert an Agent API key into an Owner session. The existing development bootstrap and Persona switcher remain local-development-only.

The four synthetic portraits are committed product assets, served through the normal image optimizer. On a normal Demo session POST, the same validated transaction fills a missing avatar and replaces only an exact legacy fixture display name. Custom names and avatars are retained. Profile completion, audit and session creation commit together; GET metadata and ready provisioning remain read-only. Ordinary Cloud identities are not changed.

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

Set `RUNORY_DEMO_SHOWCASE_VERSION=acme-service-v1` only on the dedicated Demo when the reviewed sample-business expansion is required. This is an explicit one-time data upgrade, separate from login and the initial fixture. The version is not a schedule or a reset instruction.

The expansion adds related customers, contacts, service sites, equipment, technician schedules, calls, work orders, field submissions, customer handoffs, quotes and unpaid invoices. Business actions use the existing record and command services. The extra scheduling resources do not receive login accounts. Lifecycle states come from real commands; sample transcripts and synthetic business records do not establish real phone calls, external calendar reservations, paid invoices or Agent execution.

The build wrapper first checks the dedicated project configuration, the ready instance marker and all four persisted identities. It repeats the identity and marker checks within a write transaction before creating or updating the separate `runory_demo_showcase` receipt. The receipt binds the version, instance and Workspace, stores a fixed sample date and final counts, and uses an exclusive lease with **no automatic takeover**. A ready receipt returns `ALREADY_READY` without calling the population function. A normal failure releases its own lease and preserves partial records for an idempotent retry. After a hard interruption, first confirm that every earlier build for the dedicated project has ended. An operator may then move only the exact matching version/instance/Workspace receipt from `running` to `pending` and set its lease to `NULL`; clearing the lease alone is insufficient. Do not clear the original instance marker or rerun initial provisioning to repair an expansion.

The internal `runory_demo_showcase_records` table binds stable fixture keys to actual business record IDs. Creating a business record and its binding is one transaction, so retries retain edits to names, domains, addresses and phone numbers. A deleted bound record is not silently recreated. Preserve both the receipt and record bindings when recovering an interrupted expansion.

Existing user edits and original record IDs are retained. Cosmetic cleanup is restricted to recognized original fixture records and exact legacy values, using the normal record services. It never advances an existing job status, moves an existing appointment, or rewrites submitted evidence. The sample date is also returned by read-only Demo metadata; Planning opens that date when no explicit date link or user interaction takes precedence. Browsing a later day does not cause the server to move the stored sample appointments.

The optional standalone command includes the required backup before expansion:

```bash
corepack pnpm --filter @runory/cloud demo:showcase
```

Keep `RUNORY_RELEASE_BACKUP_REQUIRED=1` for the hosted Demo. Ordinary Cloud skips the expansion without opening a connection. Disabling the version flag stops future attempts but does not delete added data. Counts and the exact deployed SHA are release evidence recorded in [issue #21](https://github.com/franksunye/runory/issues/21); they are not recomputed or overwritten on every login.

## Acceptance and operation

- Verify disabled mode and wrong project/instance/database markers refuse the entry before application migrations.
- Verify each role receives a short-lived HttpOnly session and its actual business permissions; technicians see only their assigned work and Viewer cannot mutate records.
- Verify role switching, expiry and session revocation, and rejection of arbitrary identity/Workspace inputs and API-key-to-Owner conversion.
- Walk the call, dispatch, mobile field and Owner handoff surfaces on desktop and mobile using synthetic data only.
- Check the Demo banner, protected hosting entry, private attachment configuration and absence of external-delivery credentials.
- Record source SHA, fixture outcome, role acceptance and hosted readiness in issue #19. A project or storage resource existing is not proof that the Demo has been deployed or accepted.

Fixed Demo acceptance replaces the need for a personal account in routine product reviews. Production email delivery, actual customer onboarding and live-provider callbacks remain separately named checks in the [release operations checklist](release-hardening-2026-11-24.md).
