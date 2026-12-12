# Runory Documentation

| Metadata | Value |
| --- | --- |
| Status | `canonical` |
| Topic | `documentation-governance` |
| Applies to | `v0.5+` |
| Owner | Product / Engineering |
| Last reviewed | 2026-11-24 |
| Supersedes | Earlier directory-based navigation |
| Superseded by | — |

> The governed entry point for Runory product, architecture, operations, release, and historical documentation.

Runory documentation is organized by topic authority and lifecycle rather than by filename or version number. Existing files remain in place to preserve links and history. The enforceable rules are defined in [Documentation Governance](document-governance.md).

## Start Here

| Need | Start with | Then read |
| --- | --- | --- |
| Understand Runory | [Product Definition](product/product-definition.md) | [Agent-first Product Strategy and Delivery Contract](product/agent-first-product-strategy.md), [Architecture Overview](architecture/overview.md) |
| Understand the Agent-first adoption journey | [Agent-first Product Strategy and Delivery Contract](product/agent-first-product-strategy.md) | [Self-hosted and Cloud Deployment Contract](architecture/cloud-to-local-workspace.md), [MCP / Skill Usage](mcp-skill-usage.md) |
| Start the current R&D work | [Agent-first Engineering Execution Plan](product/agent-first-engineering-execution-plan.md) | [Agent-first Product Strategy](product/agent-first-product-strategy.md), [Release Hardening](operations/release-hardening-2026-11-24.md) |
| Understand the current commercial-validation slice | [Repair Quote Review and Handoff](product/repair-quote-review-and-handoff-plan.md) | [FSM AI Market Review — 2026-11-24](research/fsm-ai-market-review-2026-11-24.md), [Product Roadmap](product/product-roadmap.md) |
| Understand reusable assets and rapid custom delivery | [Product Definition — Business Assets](product/product-definition.md#8-durable-business-assets-and-rapid-custom-delivery) | [Implementation Economics](product/implementation-economics-and-productization.md), [Customer Delivery Model](product/customer-implementation-delivery-model.md) |
| Understand the roadmap | [Product Roadmap](product/product-roadmap.md) | [Engineering Benchmark Adoption Roadmap](product/engineering-benchmark-adoption-roadmap.md), [External Benchmark Adoption Guardrails](product/external-benchmark-adoption-guardrails.md), [Adjacent Platform Landscape](research/adjacent-platform-landscape.md) |
| Understand commercial delivery | [Commercial Pricing and Packaging](product/commercial-pricing-and-packaging.md) | [Customer Implementation and Agent-assisted Delivery Model](product/customer-implementation-delivery-model.md), [Payment Product Definition](product/payment-product-definition.md), [Voice Intake Product Definition](product/voice-intake-product-definition.md) |
| Start using Runory | [Getting Started](getting-started.md) | [Workspace Guide](workspace-guide.md), [Packs and Modules](packs-and-modules.md) |
| Understand the platform | [Architecture Overview](architecture/overview.md) | [Module Architecture](architecture/module-architecture.md), [Repository Structure](architecture/repository-structure.md) |
| Build or extend Runory | [Workspace Customization Boundaries](architecture/workspace-customization-boundaries.md) | [SDK / Module Development](sdk-module-development.md), [Add a Governed Command](sdk/governed-command-development.md), [Workspace Extension Architecture](architecture/workspace-extension-architecture.md) |
| Operate Runory | [Operations Runbooks](operations/runbooks.md) | [Backup / Restore Runbook](operations/backup-restore-runbook.md), [Reusable Demo Environment](operations/demo-environment.md), [Stripe Local Development](operations/stripe-local-development.md), [Troubleshooting](troubleshooting.md) |
| Review releases | [Release Notes](release-notes.md) | [Release evidence](releases/) |
| Add or change documentation | [Documentation Governance](document-governance.md) | Run `pnpm docs:check` |

## Topic Index

### 1. Product

**Authority:** [Product Definition](product/product-definition.md)

- [Product Definition](product/product-definition.md) — canonical Agent-first product boundary, positioning and strategic objective.
- [Agent-first Product Strategy and Delivery Contract](product/agent-first-product-strategy.md) — active execution contract: public discovery, independent distribution, Cloud, business assets, governed Agent operation, acceptance benchmark, and bilingual strategic wording for commercial materials.
- [Website GTM Strategy](marketing/website-gtm-strategy.md) — active SEO/GEO discovery, evaluation, source truth, and supported self-serve adoption contract.
- [Agent-first Engineering Execution Plan](product/agent-first-engineering-execution-plan.md) — active R&D backlog, pinned baseline, batch order, dependencies, role-task coverage, and candidate/benchmark acceptance gates; the starting point for the next implementation batch.
- [Repair Quote Review and Handoff](product/repair-quote-review-and-handoff-plan.md) — active bounded work plan: selected working priority, customer hypotheses, reusable engineering assets, backlog, and separate engineering/commercial validation; supports the Product Definition without replacing v0.9 or GA gates.
- [FSM AI Market Review — 2026-11-24](research/fsm-ai-market-review-2026-11-24.md) — dated market evidence for 2026-05-24–2026-11-24, with source/maturity limits and revised competitive assumptions; informs the work plan and creates no scope by itself.
- [Commercial Pricing and Packaging](product/commercial-pricing-and-packaging.md) — Cloud subscriptions and scoped customer solutions; numerical plans, implementation bands, partner economics, and discounts remain proposed.
- [Customer Implementation and Agent-assisted Delivery Model](product/customer-implementation-delivery-model.md) — shared scope, configuration/extension, validation, UAT, cutover, and responsibility model for Cloud and custom delivery; implementation automation is built progressively.
- [Implementation Economics and Productization](product/implementation-economics-and-productization.md) — measures reusable business objects, logic, role applications, total delivery effort, and whether comparable subsequent customer solutions become faster to deliver.
- [Product Roadmap](product/product-roadmap.md) — active FSM-first milestone sequence through v4.0; v0.6–v1.0 releases are jointly gated by the companion engineering roadmap.
- [Engineering Benchmark Adoption Roadmap](product/engineering-benchmark-adoption-roadmap.md) — binding v0.6–v1.0 engineering, UX, workflow, platform, delivery, and external-benchmark maturity gates.
- [External Benchmark Adoption Guardrails](product/external-benchmark-adoption-guardrails.md) — mandatory scope, complexity, convergence, and Adopt/Adapt/Defer/Reject rules for external-reference adoption.
- [v0.7 Commercial Completion Execution Plan](product/v0.7-commercial-completion-execution-plan.md) — accepted minimal Invoice/payment-allocation scope and release gates.
- [v0.6–v0.7 External Benchmark Retrospective](releases/v0.6-v0.7-external-benchmark-retrospective-2026-07-27.md) — maps later benchmark language to released evidence and schedules the minimum Payment reconciliation gap forward.
- [v0.8 Product Maturity and Customer Access Execution Plan](product/v0.8-product-maturity-execution-plan.md) — accepted Product Surface convergence, minimum customer access, merchant-owned Stripe Connect payment, and proportional Workflow visibility scope.
- [v0.8 Product Maturity and Customer Access Technical Specification](product/v0.8-product-maturity-technical-spec.md) — binding schemas, APIs, authorization, Stripe Connect Direct-Charge, migration, compatibility, and test contract for v0.8 implementation.
- [v0.9 Repeatable Delivery and Product Convergence Execution Plan](product/v0.9-repeatable-delivery-execution-plan.md) — active real-customer repeatability, PWA notification, reconciliation, upgrade, and contract-freeze plan.
- [v0.9 Mobile PWA Notification Technical Specification](product/v0.9-pwa-notification-technical-spec.md) — binding Web Push scope for opted-in system and customer-access users, reusing the existing notification, delivery, Outbox, and mobile Service Worker foundations.
- [Runory UI Surface Technical Decision and Standards](architecture/v0.8-ui-surface-technical-decision.md) — binding Runory-native UI architecture, state, field rendering, responsive, preference, and proportionality rules derived from the Twenty study.
- [v0.8 Reference Source Study](research/v0.8-reference-source-study-2026-07-27.md) — pinned Twenty, Directus, NocoBase, Frappe, and Windmill source evidence and bounded adoption decisions behind the v0.8 specification.
- [v0.7 Planning Brief](product/v0.7-planning-brief.md) — historical discovery frame and Pareto selection questions.
- [v0.6 Foundation Architecture Stabilization Plan](architecture/v0.6-foundation-architecture-stabilization-plan.md) — active foundation consolidation that opens v0.6.
- [v1.0 GA Release Goal](product/v1.0-ga-release-goal.md) — proposed GA target.
- [Live Product Experience Plan](product/live-product-experience-plan.md) — proposed website, interactive demo, and public sandbox initiative.
- [Voice Intake Product Definition](product/voice-intake-product-definition.md) — proposed phone-to-work-order product boundary.
- [Payment Product Definition](product/payment-product-definition.md) — proposed customer-payment product boundary and SaaS-billing separation.
- [Payment POC Execution Plan](product/payment-poc-execution-plan.md) — active bounded delivery and acceptance plan.
- [Stripe Connect Pre-GA Completion Plan](product/stripe-connect-pre-ga-plan.md) — required merchant-owned Stripe settlement path before 1.0 GA.
- [Commercial FSM Customer Demand Benchmark](research/commercial-fsm-customer-demand-benchmark.md) — supporting research.
- [Adjacent Platform Landscape](research/adjacent-platform-landscape.md) — active long-term benchmark across Twenty, NocoBase, Frappe, Windmill, Directus, Odoo, and related platforms.
- [Twenty Platform Benchmark](research/twenty-platform-benchmark.md) — detailed Product Surface, Workflow Builder, Apps, and external-Agent reference.
- [Twenty UI Code-Level Study](research/twenty-ui-code-study-2026-07-27.md) — pinned UI source evidence; implementation decisions are governed by the Runory UI Surface Technical Decision.
- [v0.8 Reference Source Study](research/v0.8-reference-source-study-2026-07-27.md) — implementation-level evidence and Adopt/Adapt/Defer/Reject decisions for the v0.8 View and Workflow projection contracts.

Versioned iteration plans provide implementation history but do not override the Product Definition or a newer active specification.

### 2. User & Workspace

**Authority:** [Getting Started](getting-started.md) and [Workspace Guide](workspace-guide.md)

- [Getting Started](getting-started.md) — canonical onboarding journey.
- [Workspace Guide](workspace-guide.md) — active workspace operation guide.
- [Admin / Governance](admin-governance.md) — administration, audit, members, RBAC, and export.
- [Troubleshooting](troubleshooting.md) — active recovery guidance.
- [Self-hosted and Cloud Deployment Contract](architecture/cloud-to-local-workspace.md) — independent distribution, shared lineage, and controlled portability.

### 3. FSM

**Authority:** [FSM Canonical Execution Product Architecture](product/fsm-canonical-execution-product-architecture.md)

- [FSM Canonical Execution Product Architecture](product/fsm-canonical-execution-product-architecture.md) — canonical product blueprint.
- [Repair Quote Review and Handoff](product/repair-quote-review-and-handoff-plan.md) — focused Reactive Repair slice composing existing Quote/FSM, Forms, Workflow, Commands, Packs, and Extensions.
- [v0.5 Commercial FSM Technical Spec](product/v0.5-commercial-fsm-technical-spec.md) — current technical baseline.
- [v0.5.1 Commercial FSM Productization Technical Spec](product/v0.5.1-commercial-fsm-productization-technical-spec.md) — active productization specification.
- [v0.5.1 Mobile Field Work Spec](product/v0.5.1-mobile-field-work-spec.md) — mobile field-work experience.
- [FSM Owner Single-role E2E Acceptance Runbook](product/fsm-owner-single-role-e2e-acceptance-runbook.md) — active acceptance procedure.
- [FSM Owner E2E Run — 2026-07-14](releases/fsm-owner-e2e-run-2026-07-14.md) — release evidence.
- [v0.9 E2E Gate Remapping — 2026-07-31](releases/v0.9-e2e-gate-remapping-2026-07-31.md) — active G0–G5 means for v0.9 (Playwright G2 vs human/Agent G3).
- [v0.9 G1/G2 Binding Evidence — 2026-07-30](releases/v0.9-g1-g2-binding-evidence-2026-07-30.md) — clean-SHA PASS for G1 and G2 projection subset; full G2 remains open.
- [FSM Pack Plan](product/fsm-pack-plan.md) — Pack planning context.
- [v0.5 Commercial FSM Execution Plan](product/v0.5-commercial-fsm-execution-plan.md) — historical implementation context.
- [Voice Intake Technical Specification](product/voice-intake-technical-spec.md) — proposed Twilio + Retell + Runory implementation.
- [Voice Intake POC Execution Plan](product/voice-intake-poc-execution-plan.md) — active bounded delivery and acceptance plan.

### 4. Platform & Extensibility

**Authority:** [Architecture Overview](architecture/overview.md)

- [Architecture Overview](architecture/overview.md) — canonical platform overview.
- [Runory UI Surface Technical Decision and Standards](architecture/v0.8-ui-surface-technical-decision.md) — Runory-native shared UI boundary and implementation rules informed by Twenty without copying its UI runtime.
- [v0.6 Foundation Architecture Stabilization Plan](architecture/v0.6-foundation-architecture-stabilization-plan.md) — active cross-cutting architecture review and refactoring plan.
- [Module Architecture](architecture/module-architecture.md) — module boundaries and composition.
- [Workspace Customization Boundaries](architecture/workspace-customization-boundaries.md) — canonical Metadata, Workflow, and governed Extension decision guide.
- [Workspace Extension Architecture](architecture/workspace-extension-architecture.md) — governed workspace customization.
- [Thin FSM and Agent Runtime Architecture](architecture/thin-fsm-agent-runtime.md) — proposed event-driven Agent Task and Runner operating model.
- [Agent Operations](agent-operations.md) — plan, preview, apply, audit, and rollback.
- [SDK / Module Development](sdk-module-development.md) — active authoring guide.
- [Module SDK](sdk/module-sdk.md) — SDK reference.
- [v0.5 Layered Architecture Review](architecture/v0.5-layered-architecture-review.md) — architecture review and rationale.
- [Voice Intake Integration Boundary](architecture/voice-intake-integration-boundary.md) — proposed conversation-channel adapter and command boundary.
- [Payment Integration Boundary](architecture/payment-integration-boundary.md) — proposed business-payment Module and provider-adapter boundary.
- [Payment Technical Specification](product/payment-technical-spec.md) — proposed Stripe-first provider-neutral implementation.
- [Stripe Connect Pre-GA Completion Plan](product/stripe-connect-pre-ga-plan.md) — Connect Direct Charges delivery and GA acceptance gate.
- [Command Runtime Performance Baseline](architecture/command-runtime-performance-baseline.md) — proposed performance model, budgets, and v0.6 acceptance baseline.
- [Performance Optimization Plan](architecture/performance-optimization-plan.md) — deployment-specific optimization work.
- [Internationalization Architecture](architecture/internationalization.md) — localization architecture.

### 5. Command, Workflow & Forms

**Authority:** [Contract-driven Command Architecture](architecture/contract-driven-command-architecture.md)

- [Contract-driven Command Architecture](architecture/contract-driven-command-architecture.md) — canonical command and mutation architecture.
- [v0.6 Command Architecture Stabilization TODO](architecture/v0.6-command-architecture-stabilization-todo.md) — active Command-kernel workstream within v0.6.0.
- [Command Runtime Performance Baseline](architecture/command-runtime-performance-baseline.md) — performance risks, measurement scenarios, and optimization order.
- [Workspace Extension Architecture](architecture/workspace-extension-architecture.md) — governed customization boundary.
- [Thin FSM and Agent Runtime Architecture](architecture/thin-fsm-agent-runtime.md) — Agent Tasks must execute through the same governed Command boundary.
- [v0.5 Commercial FSM Technical Spec](product/v0.5-commercial-fsm-technical-spec.md) — lifecycle implementation example.
- [v0.5.1 Mobile Field Work Spec](product/v0.5.1-mobile-field-work-spec.md) — forms and workflow behavior in field use.
- [Payment Technical Specification](product/payment-technical-spec.md) — financial Command, idempotency, webhook, and refund rules.
- [Product Roadmap](product/product-roadmap.md) — product milestones and binding engineering-gate linkage.
- [Engineering Benchmark Adoption Roadmap](product/engineering-benchmark-adoption-roadmap.md) — workflow, Product Surface, Agent-contract, and engineering maturity sequencing.
- [External Benchmark Adoption Guardrails](product/external-benchmark-adoption-guardrails.md) — mandatory anti-fragmentation and complexity controls for benchmark-driven changes.

New command, workflow, form, or customization documents must state whether they support or supersede this authority.

### 6. Identity & Access

**Authority:** [Admin / Governance](admin-governance.md)

- [Admin / Governance](admin-governance.md) — identity, membership, RBAC, audit, and export.
- [Architecture Overview](architecture/overview.md) — platform context.
- [Workspace Guide](workspace-guide.md) — user-facing workspace behavior.

### 7. Packs, Catalog & SDK

**Authority:** [Packs and Modules](packs-and-modules.md)

- [Packs and Modules](packs-and-modules.md) — canonical user-facing model.
- [Concepts](concepts.md) — SaaS Core, Module, Pack, Template, Extension, Agent Operation, and Catalog definitions.
- [SDK / Module Development](sdk-module-development.md) — active authoring guide.
- [Add a Governed Command](sdk/governed-command-development.md) — tested Manifest template, generated Contract checks, and Provider boundary guide.
- [Module SDK](sdk/module-sdk.md) — SDK specification.
- [FSM Pack Plan](product/fsm-pack-plan.md) — domain Pack example.

SDK POC and customer validation reports are evidence, not normative SDK specifications.

### 8. Operations

**Authority:** [Operations Runbooks](operations/runbooks.md)

- [Operations Runbooks](operations/runbooks.md) — canonical operations entry.
- [Backup / Restore Runbook](operations/backup-restore-runbook.md) — active resilience procedure.
- [Attachment Storage](operations/attachment-storage.md) — persistent private objects, scanning and migration.
- [2026-11-24 Release Hardening](operations/release-hardening-2026-11-24.md) — audit batches 1–2, compatibility and deployment checks.
- [Troubleshooting](troubleshooting.md) — active diagnosis and recovery guide.

Drill reports validate runbooks and remain separate from normative procedures.

### 9. Releases & Evidence

**Authority:** [Release Notes](release-notes.md)

- [Release Notes](release-notes.md) — canonical release history.
- [Release evidence directory](releases/) — test reports, E2E runs, drill results, and release validation artifacts.
- [FSM Owner E2E Run — 2026-07-14](releases/fsm-owner-e2e-run-2026-07-14.md) — indexed evidence example.

Evidence records what happened at a point in time and must not silently become a product or architecture specification.

### 10. Historical Plans

The numbered documents in the `docs/` root and versioned v0.1–v0.4 plans preserve product and architecture evolution. They are not current authority unless a canonical or active document explicitly references them.

Representative historical material:

- [Vision](02-vision.md)
- [Architecture](03-architecture.md)
- [Cloud-first Architecture Pivot](04-architecture-pivot-cloud-first.md)
- [Cloud-first POC Progress](05-cloud-first-poc-progress.md)
- [Next Steps Roadmap](06-next-steps-roadmap.md)
- [SaaS Core Implementation Plan](08-saas-core-implementation-plan.md)
- [v0.2 Productization Plan](product/v0.2-productization-plan.md)
- [v0.3 Iteration Spec](product/v0.3-iteration-spec.md)
- [v0.4 Public Free Launch Plan](product/v0.4-public-free-launch-plan.md)

## Lifecycle

| Status | Meaning |
| --- | --- |
| `canonical` | Current authoritative source for a bounded topic. |
| `active` | Current guide, runbook, or implementation specification. |
| `proposed` | Design or plan not yet adopted as the baseline. |
| `historical` | Retained context that no longer directs current work. |
| `evidence` | Point-in-time test, drill, acceptance, migration, or release record. |

See [Documentation Governance](document-governance.md) for required metadata, supersession rules, placement, review cadence, and enforcement.

## Governance Rules

1. Start from this index and identify the topic authority before adding a document.
2. Do not create a competing canonical source for the same bounded topic.
3. Versioned plans and TODOs default to `proposed`; completed tests and reports default to `evidence`.
4. Adoption of a proposal must update its lifecycle and the relevant topic index.
5. Historical files remain available but do not appear as primary onboarding material.
6. Important documents must be reachable from this page through Markdown links.
7. Moves and renames require a separate migration PR with link validation.
8. New or materially edited documents must pass `pnpm docs:check`.

## Maintenance Checklist

- [ ] Select a `Topic` and `Status`.
- [ ] Add the required metadata table.
- [ ] Link the document into the appropriate topic graph.
- [ ] Identify the authority it supports or supersedes.
- [ ] Update `Supersedes` / `Superseded by` when authority changes.
- [ ] Keep evidence separate from normative specifications.
- [ ] Run `pnpm docs:check` and resolve errors.
- [ ] Update `Last reviewed` only after a material review.

