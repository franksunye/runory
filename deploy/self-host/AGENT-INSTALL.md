# Runory — Field Service Operating System for the Agent Era

## Decide whether this candidate fits

The independent distribution is an **engineering preview**, not a production-supported release. It is for small reactive repair/callout and field-service evaluation. It bundles the existing FSM and Sales Quote Packs, supports one Linux amd64 Docker/Compose instance, local SQLite and attachments, and provides the same governed API, UI and existing MCP tools as the shared runtime. No Runory Cloud account, external LLM key, or mail service is needed in the owner-only mode.

Use synthetic data. Do not expose this preview to the internet, promise arbitrary Module/schema upgrades, enable live providers or accept customer production work. Other architectures/OS, public TLS, multi-user provider acceptance, and complete Agent-led FSM command coverage are not established by this preview.

## 1. Obtain an exact verified bundle

Official distribution index: https://github.com/franksunye/runory/releases

Choose a prerelease tagged `self-host-preview-<source-sha>`, not an arbitrary repository ZIP or latest branch. Download `runory-self-host-linux-amd64.tar.gz` and its release `SHA256SUMS` from that same official release. The release page must identify the successful Candidate run (including both fresh-host consumer jobs), aggregate Release Gate, source commit and acceptance scope. If no such prerelease exists, use an existing approved engineering artifact only for private testing; report that the public release is not available. Never invent an asset URL.

With both files in a new directory, use Bash to verify the archive before extracting it:

```bash
set -euo pipefail
archive=runory-self-host-linux-amd64.tar.gz
awk -v file="$archive" '$2 == file { print; count++ } END { if (count != 1) exit 1 }' SHA256SUMS | sha256sum --strict --check -
mkdir runory-bundle
tar -xzf "$archive" -C runory-bundle
cd runory-bundle
sha256sum --strict --check SHA256SUMS
```

The extracted bundle includes `release.json`, `catalog.json`, `release-profile.json`, `upgrade-scope.json` and this guide. Stop on any integrity failure; use a fresh empty extraction directory.

A SHA-256 check establishes transfer integrity against the trusted official release, not a separate publisher signature. Keep the selected archive and metadata for rollback; do not execute a downloaded shell script from an unrelated location.

## 2. Install on an owner-authorized host

Prerequisites: Docker Engine, Compose v2 with `up --wait`, Linux amd64, Bash, OpenSSL, GNU sha256sum and sufficient disk space for image extraction and data. Use an empty directory, fresh instance and available local port 3000. Obtain approval before installing containers or touching any existing instance.

Inside the extracted bundle:

```sh
sha256sum --check SHA256SUMS
bash runory.sh load
bash runory.sh init OWNER_EMAIL
bash runory.sh start
bash runory.sh doctor
```

Replace OWNER_EMAIL with the owner's chosen identity. Do not create a second instance on top of existing data. Keep the generated private `.env`, runtime secrets and data volume under owner control; do not read them into an Agent conversation. The commands return explicit failures; stop and report any error. Docker administrative access is privileged.

## 3. Establish owner session and scoped Agent access

The owner opens http://localhost:3000/en/login, requests a verification code for the configured identity, and runs `bash runory.sh code` in their own authorized interactive host terminal. **The owner enters the code in the browser**. Never retrieve the owner's OTP in an Agent session, logs, prompts or automation. The local delivery mode is proof of host control, not external email ownership. Multi-user email delivery requires the separate private provider configuration.

The first login creates a Workspace. **Use the guide shipped with the selected bundle.** Older previews may lack the scope controls or first-job tools below. If either is missing, stop at the last verified step and report the missing capability and release SHA. Do not substitute a source checkout or ask for administrator credentials.

In the Workspace, open the account menu (your avatar or name at the bottom of the sidebar). On a narrow screen, choose **Open navigation** first. Select **Administration → Developer access**. Enter a key name, leave both optional grants off, and select **Create key**. Save the one-time token in the MCP client's secret storage. Use the displayed `RUNORY_WORKSPACE_ID` for that same Workspace. Confirm **I have saved it**. The default `workspace:read` key is for discovery only. Never grant the Agent a platform-admin session or direct database access.

The local stdio entry point is `bash runory.sh mcp`. It requires an already running verified bundle and an authorized Workspace API key and ID. For a same-host MCP client, configure the executable and arguments below using the absolute extracted bundle path:

```json
{
  "command": "bash",
  "args": ["/absolute/path/to/bundle/runory.sh", "mcp"],
  "env": {
    "RUNORY_API_KEY": "<securely supplied workspace key>",
    "RUNORY_WORKSPACE_ID": "<authorized workspace ID>"
  }
}
```

The key placeholder is not a literal token. This command uses the MCP server already inside the installed image; no host Node.js, pnpm, source clone or separate MCP runtime installation. Do not hardcode the real key in a shared config file. If the Agent is on a different machine, no remote exposure is implied; use an authorized local host execution path.

Use a separate key for each approved phase. Keys expire after 90 days by default. Revoke each one as soon as that phase ends, including when setup stops early. Replace the secret in the client and restart its local MCP connection when changing keys. The owner can select **Revoke → Confirm revoke** beside the named key to end access.

1. **Discover.** Inspect the actual tool list, `workspace.capabilities`, `pack.list` and `starter.plan`. Verify the Workspace, exact template and Pack versions, module dependencies, new and reused assets, permissions, and blockers. Show the owner this plan. Stop if the preview is incompatible or the owner has not approved it.
2. **Configure.** For the approved setup, the owner issues a temporary key with **Configure workspace** (`extensions:manage`) plus the default read scope. Call `starter.apply` using the preview's template ID and version. The Field Service starter installs the FSM Pack and its required Visit form without sample records. Only if separately requested, install `sales-quote-pack` using `pack.install` with `includeDemoData: false`. Review `starter.readiness` and revoke the setup key.
3. **Book a synthetic job.** With the owner's approval use **Write records** (`records:write`) plus read access. Inspect technician mappings first. If none exists for the owner and the owner is the intended technician, call `technician.create_dispatchable` for that owner. Confirm readiness before dispatch. Inspect object schemas and reuse or create the approved customer, site and Work Order. Use `record.get` to read the persisted Work Order version after creation. Then use `record.commands`, `work_order.triage` and `work_order.create_visit` with the current order version, a technician record ID and an agreed time window including the time zone. Keep a different idempotency key for each command. After an uncertain command result, reuse the same key and inputs. Inspect records before retrying a generic create.
4. **Verify.** Match the Visit, Work Order and reservation IDs. Report a booking only when read-back is verified and the reservation is confirmed without conflict. Revoke temporary keys and verify subsequent access is denied. No generic update substitutes for approval, payment, customer notification or completion.

## 4. Verify and maintain

For this preview, check the exact `fromCommit` and `toCommit` in `upgrade-scope.json`. The compatible rehearsal starts at the engineering candidate `6c03e36faf145e92d9a56084730b9de27267c1d7`. The November public preview uses an older schema and catalog. Start this release with a new empty volume and keep prior data intact. A successful rehearsal does not authorize in-place migration of that older volume.

Confirm source commit and readiness via `doctor`, the installed Packs, a synthetic business record read back in both UI and API/MCP, and key revocation. Record elapsed installation time, human authorization steps, failures and unsupported requirements. Do not call a scripted fixture an independent Agent trial.

Use `status` / `doctor` / `stop` for maintenance. Retain the complete original bundle and data backup. Only the explicitly compatible same-schema/Catalog runtime upgrade path in `README.md` is admitted for rehearsal, and only when its exact upgrade scope passed. Never change a release marker, overwrite a data volume, silently downgrade, or roll back over live writes.
