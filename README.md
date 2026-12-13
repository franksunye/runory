# Runory

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Public Preview](https://img.shields.io/badge/status-public%20preview-orange.svg)](docs/product/v0.4-public-free-launch-plan.md)
[![MCP](https://img.shields.io/badge/MCP-enabled-5C5CFF.svg)](docs/mcp-skill-usage.md)
[![Contributions Welcome](https://img.shields.io/badge/contributions-welcome-brightgreen.svg)](CONTRIBUTING.md)

> **Tell it. Run it.**

**Runory — Field Service Operating System for the Agent Era.** Runory is open-source field service management software for small repair teams. Connect your own AI agent through MCP to check a work order, schedule a technician and verify a confirmed appointment. People control access, approve changes and review the work.

[Website](https://getrunory.com/en/) · [Repair job workflow](https://getrunory.com/en/solutions/repair-job-management/) · [Work order template](https://getrunory.com/en/templates/repair-work-order/) · [Setup with your own AI](https://getrunory.com/en/guides/assemble-repair-software-with-ai/)

Runory Cloud and the [self-hosted engineering preview](https://getrunory.com/en/docs/) share one runtime. This repository also contains work in progress. Check the [release notes](docs/release-notes.md) for availability, the [Product Definition](docs/product/product-definition.md) and [Agent-first Product Strategy](docs/product/agent-first-product-strategy.md) for planned capabilities, and the [Cloud offer](https://getrunory.com/en/pricing/) for commercial terms.

## What is in this repository

| Area | Path | Description |
| --- | --- | --- |
| Cloud app | `apps/cloud` | Next.js App Router application; shared product UI and HTTP interfaces |
| CLI | `apps/cli` | Runory CLI for local and scripted operations |
| MCP server | `apps/mcp` | MCP stdio adapter exposing Runory operations to agents |
| Platform core | `packages/platform-core` | Metadata runtime, packs, extensions, audit, catalog, releases |
| Contracts | `packages/contracts` | Shared types, constants, and zod schemas |
| SDK | `packages/sdk` | Module SDK for building, validating, and publishing packs |
| SDK testing | `packages/sdk-testing` | Test harness for SDK and module development |
| Catalog | `catalog/` | Module, Pack, and Template manifests + demo data |

## Business Packs

Runory ships business capabilities as **Packs** — declarative, versioned delivery units that bundle objects, fields, views, navigation, permissions, and dashboard widgets.

| Pack | Category | Status |
| --- | --- | --- |
| CRM Lite Pack | CRM | Available (recommended) |
| Field Service Management Pack | Field Service | Available (recommended) |
| After-sales Service Pack | After Sales | Available |
| Customer Service Pack | Customer Service | Available |
| Marketing Capture Pack | Marketing | Available |
| Sales Quote Pack | Sales | Available |
| AI Visibility / GEO Seed Pack | AI Visibility | Exploratory |

See [catalog/packs/](catalog/packs/) for manifests and demo data, or visit the public [Packs page](https://getrunory.com/en/packs/) for the product-facing overview.

## Documentation

Start with the governed [Documentation Index](docs/README.md). It identifies each topic's authoritative source, current specifications, supporting material, historical plans, and release evidence. Public documentation is also surfaced on the [Docs page](https://getrunory.com/en/docs/).

| Document | Description |
| --- | --- |
| [docs/README.md](docs/README.md) | Documentation governance, topic index, lifecycle, and authority matrix |
| [docs/getting-started.md](docs/getting-started.md) | Getting Started — the canonical journey |
| [docs/concepts.md](docs/concepts.md) | Concepts — SaaS Core, Module, Pack, Template, Extension, Agent Operation, Catalog |
| [docs/workspace-guide.md](docs/workspace-guide.md) | Workspace Guide — operating the workspace day to day |
| [docs/packs-and-modules.md](docs/packs-and-modules.md) | Packs and Modules — install, demo data, catalog |
| [docs/agent-operations.md](docs/agent-operations.md) | Agent Operations — plan / preview / apply / rollback |
| [docs/mcp-skill-usage.md](docs/mcp-skill-usage.md) | MCP / Skill Usage |
| [docs/sdk-module-development.md](docs/sdk-module-development.md) | SDK / Module Development |
| [docs/admin-governance.md](docs/admin-governance.md) | Admin / Governance — audit, members, RBAC, export |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Troubleshooting — common issues and recovery |
| [docs/release-notes.md](docs/release-notes.md) | Release Notes and changelog |
| [docs/architecture/overview.md](docs/architecture/overview.md) | Architecture overview |
| [docs/product/product-definition.md](docs/product/product-definition.md) | Product definition |
| [docs/product/v0.4-public-free-launch-plan.md](docs/product/v0.4-public-free-launch-plan.md) | v0.4 public free launch plan |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Development workflow and contribution standards |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting and supported-version policy |

## Self-hosted — engineering preview

Start with the [current preview and its installation guide](https://getrunory.com/en/docs/). The [official release index](https://github.com/franksunye/runory/releases) lists the available versions. Download the archive and `SHA256SUMS` from the same release. Verify the archive and its contents, then follow the included `AGENT-INSTALL.md`.

The prebuilt image includes Field Service Management and Sales Quote for one Linux amd64 host with Docker Compose, local SQLite and local attachments. The owner can sign in without a Cloud account or an external mail service. Use a new volume and synthetic records in a private environment. This preview has no production support.

The [Agent safety contract](deploy/self-host/AGENT-INSTALL.md) and [operator reference](deploy/self-host/README.md) describe the source tree. Use the bundled guide and check the installed tools before making changes.

## Local development

Requirements: Node.js 20+, pnpm 9+.

```bash
pnpm install
pnpm dev
```

Runory Cloud runs at `http://localhost:3000`.

Set `PLATFORM_DEV_BOOTSTRAP=true` in `.env.local` to auto-authenticate as a local dev owner without email OTP. See [docs/getting-started.md](docs/getting-started.md) for the full dev onboarding flow.

### Dev database

The Cloud app uses SQLite (libsql). Migrations apply lazily on first DB access. If migration drift occurs:

```bash
pnpm --filter @runory/cloud db:status   # inspect current migration state
pnpm --filter @runory/cloud db:reset    # reset dev DB and re-run all migrations
pnpm --filter @runory/cloud bootstrap:demo  # seed catalog and create a demo workspace
```

### MCP server

```bash
pnpm mcp             # MCP stdio adapter
```

See [docs/mcp-skill-usage.md](docs/mcp-skill-usage.md) for configuration and operation details.

## Quality gates

```bash
pnpm typecheck       # TypeScript typecheck across all workspaces
pnpm -r test         # Run all test suites
pnpm --filter @runory/cloud build   # Production build
```

## Open source

Runory is licensed under the [Apache License 2.0](LICENSE). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes. Please report suspected vulnerabilities privately according to [SECURITY.md](SECURITY.md).

## Project direction

Runory develops its core code, architecture decisions, and product evolution in public. Cloud provides a managed experience while the open runtime preserves long-term deployment and data choices.

- **Primary adoption path (target)**: Agent discovers Runory → selects a supported release/deployment → installs or provisions → composes/configures → operates and verifies.
- **Deployment forms**: independent Self-hosted and managed Cloud, each supported only to the extent of its published acceptance evidence.
- **Human and professional delivery**: role UI, configuration, Managed Extensions and SDK using the same governed Runtime.

See [docs/product/v0.4-public-free-launch-plan.md](docs/product/v0.4-public-free-launch-plan.md) for the current iteration plan and [docs/release-notes.md](docs/release-notes.md) for version history.
