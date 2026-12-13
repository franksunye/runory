# Runory Website GTM Strategy

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `product` |
| Applies to | Current website and B4 discovery delivery |
| Owner | Product / Engineering |
| Last reviewed | 2026-12-13 |
| Supersedes | The 2026-07-15 proposed pilot-led website journey |
| Superseded by | — |

## Purpose and authority

The website helps a repair business discover Runory, understand its reusable capabilities, evaluate a supported solution, and reach a self-serve starting point. SEO and search-enabled Agent discovery are the primary acquisition work. Business development, outbound selling, and a required paid implementation are not the default adoption path.

This strategy supports the [Product Definition](../product/product-definition.md) and [Agent-first Product Strategy and Delivery Contract](../product/agent-first-product-strategy.md). [Issue #29](https://github.com/franksunye/runory/issues/29) owns the discovery work; [#36](https://github.com/franksunye/runory/issues/36) owns independent Cloud activation; [#43](https://github.com/franksunye/runory/issues/43) coordinates the two workstreams. Planned outcomes must remain distinct from accepted product and release evidence.

## Positioning and initial audience

Runory is a field service operating system for the Agent era. Users should be able to use their own supported Agent to assemble and adapt maintained business assets, then operate the same records and rules through PC web and an installable mobile PWA.

The first content hypothesis is an English-speaking owner, dispatcher, or operations builder at a reactive-repair business with roughly 2–10 field technicians. Start with one plumbing-repair example inside the FSM offer. This is a testable audience and messaging hypothesis, not verified demand volume or a separate product fork.

Explain the concrete job: customer request → work order → appointment → field evidence and review. Show which Packs, configuration, permissions, and human decisions support it. Do not turn a source capability into a claim of accepted full-journey or provider support.

## Standard journey

1. A user or search-enabled Agent finds an original solution explanation, useful template, or reproducible assembly guide.
2. The page explains the intended user, actual workflow, reusable assets, operating limits, and supported deployment profile.
3. The visitor evaluates real product evidence or follows the verified installation path. The public sample uses the product’s read-only workspace components. The separate shared Demo stays protected.
4. The visitor starts the supported self-serve flow. Cloud activation is accepted only after #36 proves a fresh user can create a persistent real work order and appointment without staff setup.
5. Meaningful repeat use and later subscription adoption feed back into product and commercial decisions.

The work order template and optional guided tour link to the hosted early-access sign-in with the repair starter selected. Keep a working example and the verified installation contract available to visitors who do not want an account. A successful sign-in alone cannot close #36. Existing pilot pages may remain as historical or specialist material while their copy is reconciled. They must not become a mandatory prerequisite for using the standard offer. No launch-time or production-readiness promise is inferred from a suggested timeline.

## One evidence-backed content set

Reuse existing URLs when they already serve the same purpose:

| Asset | What the visitor receives | Evidence and next action |
| --- | --- | --- |
| Repair-job solution | The problem, workflow, users, PC/PWA experience, and limits | Actual product screens and supported evaluation/start route |
| Starting template | Fields, relationships, example records, and supported variation | A matching installed template or clearly disclosed availability |
| Agent assembly guide | Brief, actual assets, permissions, configuration, verification | Reproducible #38 result and explicit client/transport |
| Versioned capability reference | Installed operations, dependencies, versions, and constraints | Current contracts and exact release evidence |

Avoid near-identical trade pages or generic AI articles. Expand the set after observed intent and activation evidence. Screenshots and examples must come from the current implementation; label synthetic data.

### Templates and guided setup

The bilingual [template collection](https://getrunory.com/en/templates/) links intake and dispatch to the [field service report](https://getrunory.com/en/templates/field-service-report/). Visitors can copy or print a blank worksheet. A field report records what the technician observed and did. A person reviews the result. Neither worksheet creates a live customer record or installs a new Pack.

The work order page lets the owner evaluate a sample, copy a scoped Agent brief or start Cloud setup. Cloud sign-in preserves only the selected starter. No sample data, record IDs or visitor identifiers are transferred in the link. Measure the template entry and the separate guided tour exit independently.

### First repair evaluation entry

The public website is built from `deploy/website` on the Cloudflare Worker `getrunory-website`. Both [English](https://getrunory.com/en/) and [Chinese](https://getrunory.com/zh/) homepages link to the repair solution, work order template and AI setup guide. Each page links to the other two and its translation. The public paths below use a trailing slash and support both `/en/` and `/zh/`.

The separate Next.js implementation in `apps/cloud` supplies the English reference content and product checks.

- `/en/solutions/repair-job-management` explains a small repair team's customer → site → work order → visit → evidence/review workflow, with a clearly labeled synthetic plumbing example and the office PC / field PWA roles.
- `/en/templates/repair-work-order` explains selected fields and relationships from `small-business-field-service@1.0.0` and `fsm-pack@1.2.0`, links the maintained manifests, and provides owner and dispatcher briefs for an Agent. A catalog-drift check verifies the described fields, relationships, role permissions, and source versions.
- `/en/guides/assemble-repair-software-with-ai` walks through preview, approval, installation, technician setup, the optional dispatcher field and confirmation of one reservation. It describes a source build over stdio MCP and links to synthetic evidence.

In the Next.js implementation, the homepage's primary content action and the Plumbing Repair entry on the solutions index lead into this evaluation path. The solution and template offer the verified release index and `AGENT-INSTALL.md` as the currently available installation route, with the engineering-preview profile stated in a separate availability section. They do not require a pilot request or expose the protected Demo.

The template describes maintained assets. Verify the actual versions and tools in the selected bundle before following the guide. Track independent Cloud activation in #36 and independent assembly acceptance in #38. Publication, crawlability, indexation, and user conversion require separate deployment and market evidence.

### Repeatable installation evidence

On 2026-12-13, [two fresh Linux amd64 runners](https://github.com/franksunye/runory/actions/runs/49107100096) downloaded [the public engineering archive](https://github.com/franksunye/runory/releases/tag/self-host-preview-636149ae839975e97141e68f48febe20a89b53ec). Each checked the release digest and internal files, loaded the packaged image and started an empty local installation. The [test harness](https://github.com/franksunye/runory/tree/6996b39b3d7d59ec23c226e22b8954b04f7bb5f8/apps/cloud/scripts) used a simulated operator, a separate stdio MCP client and synthetic records. It used no application source checkout for the server.

| Chromium profile | Install and health check | Download through final read-back | Result after stop and restart |
| --- | --- | --- | --- |
| [1440 × 900](https://github.com/franksunye/runory/actions/runs/49107100096/job/151058108664) | 38 s | 67 s | One linked work order, one visit, one confirmed conflict-free reservation |
| [430 × 932](https://github.com/franksunye/runory/actions/runs/49107100096/job/151058108958) | 42 s | 77 s | Same counts on a second clean host |

Both runs checked exact dispatch replay, customer and service-site links, owner assignment, visible customer records, revocation of all three temporary keys over MCP and HTTP, and logout. The times are automated trial results. No real email delivery, installed mobile device, unassisted customer activation, or second business configuration was tested. Keep these runs out of [#32](https://github.com/franksunye/runory/issues/32) and [#36](https://github.com/franksunye/runory/issues/36) growth counts.

## Technical discovery contract

- `NEXT_PUBLIC_SITE_URL` is the optional canonical marketing origin. It takes precedence over `NEXT_PUBLIC_APP_URL`, which continues to own application return URLs. Both must be absolute HTTP(S) origins without credentials, path, query, or fragment for marketing use.
- The marketing Worker uses `https://getrunory.com` for public canonicals, alternates, the sitemap and Agent discovery. On the official Cloud deployment, duplicate marketing pages use website canonicals with trailing slashes and request no indexing. Cloud keeps its sign-in, starter and workspace routes. Verify these origins independently after a release.
- Public marketing routes already use `/en` and `/zh`. Canonicals, Open Graph URLs, sitemap locations, language alternates, and machine-readable product links must point to those served URLs rather than the unprefixed locale redirect. English is the `x-default` destination.
- Include existing public pages only. Do not generate `lastModified` from the current time or deployment time. Add it when a meaningful content revision date is maintained.
- The website Worker advertises the bilingual workflow, guide, template collection and both template details in its sitemap and `llms.txt`. The official Cloud mirror omits sitemap advertising and emits an empty URL set. In the separate Next.js implementation the waterproofing-repair, repair-job-management, and repair-work-order template pages have English body copy only, so their duplicate /zh URLs canonicalize to /en and are not advertised as Chinese translations. Entry links to the new repair pages use their canonical English URLs. Locale URLs do not by themselves prove translation completeness or organic performance.
- Keep application routes, account access, customer access, mobile work, and Demo out of the public sitemap and mark their responses `noindex`. Robots directives are indexing hints; authorization remains the data-access boundary.
- Demo deployments and Vercel previews do not publish a sitemap or Agent discovery text and reject indexing. Never remove Demo authentication to make an SEO check pass.
- Public explanation pages remain readable without sign-in. Structured data must describe visible content; never invent prices, ratings, reviews, release status, or customer outcomes.
- The source-level crawler rule remains `User-agent: *` for permitted public paths. Search crawler controls and model-training crawler controls are separate decisions; this increment does not introduce a new training opt-out policy.
- `llms.txt` is a concise discovery aid, not an access protocol, client compatibility certificate, or ranking mechanism. It describes the actual stdio MCP transport and accepted preview boundary and links to current contracts.

Deployment verification must record the actual canonical origin, redirects, status, rendered metadata, robots, sitemap, private-surface authorization, and any access limitation. Search Console access and indexing are separate checks. Local source tests do not establish those live facts.

## Measurement and decisions

Use the [search baseline](search-baseline-2026-12-13.md) for page-level checks and keyword opportunities. The [independent discovery trials](geo-discovery-2026-12-13.md) record the neutral tasks and the responses they produced.

Track the funnel with raw counts and explicit unknowns:

| Stage | Observation |
| --- | --- |
| Search visibility | Search Console impressions/clicks by page and query, with nonbrand queries where available |
| Visits | Actual landing sessions and source attribution; unknown remains unknown |
| Evaluation | Product evidence or installation/start interactions |
| Activation | Independent first real work order plus appointment, time to value, and assistance required |
| Continued use | Meaningful recurring operations by real companies |

Search clicks and site sessions are different measures. An Agent citation is not a visit or an activated user. Synthetic verification is not organic adoption.

For Agent discovery, repeat the same three neutral search-enabled tasks before and after publication: find request-to-appointment software; find a repair workflow adaptable with the owner's own AI; compare self-serve deployment and customization requirements. Do not name Runory or preload its Skill. Retain prompts, date, Agent/model when known, retrieved URLs, factual accuracy, selections, and failures. Three tasks provide directional evidence only.

Review weekly and at each delivery exit. Low exposure calls for crawl/intent investigation; exposure without evaluation calls for promise and usability review; failed activation points to #36; weak repeat use points to #32. No indexing, ranking, citation, or conversion guarantee is made.

### Runory Web measurement

Use the [weekly measurement review](measurement-weekly.md) for the date range, exclusions, handoff events and decisions.

Use one GA4 web stream for the public site and the hosted product. The [shared client](../../apps/cloud/public/runory-analytics.js) only enables Google Analytics after a local opt-in on each origin. Keep enhanced measurement, advertising features and Google signals off. Check the consent control, policy and the [website events](../../deploy/website/README.md#optional-website-analytics) whenever a new entry page ships. The separate protected Demo, preview and customer installations stay outside this stream.

Start with landing page, hostname and session source / medium. Referrers are limited to known origins. The tag drops raw URLs, query strings, fragments, record keys and customer content. Treat absent attribution as unknown. A visit from an AI domain is evidence of a referral only. With separate consent and cookies, a shared stream alone cannot connect a particular website visitor to a Cloud organization.

| Report | Interpretation |
| --- | --- |
| Discovery | Compare Search Console Web clicks to consented landing sessions by page, language and date. Keep the reporting time zone consistent. |
| Evaluation | Segment visitors who reach a template, copy an Agent brief, open the public workspace and view a sample order. The guided tour is optional. Count `cloud_click` on each supported entry separately from registrations. |
| Cloud onboarding | Use an open funnel from `sign_up` through `template_installed` to `first_visit_scheduled`. Returning OTP sessions emit `login`. The default workspace comes with registration, so `workspace_created` only measures an additional manual creation. |
| Repeat use | Compare returning activity with authorized aggregate business evidence in #32. Neither sign-in nor a GA returning browser establishes continued work by a company. |

The Cloud browser reports a fixed milestone only after a successful matching server response. Count the owner’s initial Field Service starter and the workspace’s first conflict-free dispatch if that dispatch qualifies. Require a linked customer, matching site, scheduled service visit, technician and confirmed reservation. Exclude workspaces with sample packs, identified tests, replays and key-based actions. An earlier ineligible conflict-free dispatch can suppress a later signal. Lost responses, nonconsenting browsers and content blockers also cause undercounting. Never infer an organic or unassisted activation from this signal alone.

Use a fresh tab with `#runory-analytics-check` on the initial homepage URL for authorized smoke checks. Opt in on that tab. Verify `debug_mode` and `traffic_type=internal` before evaluating results. Keep internal traffic out of growth reports. Do not submit sample bookings to a live customer workspace. For rollback, restore the prior website and Cloud releases independently. Leave observations in the Runory property and record the affected time window.

## Presentation

Keep the established warm ivory, near-black typography, orange accent, and restrained product imagery. Explain one practical workflow before architecture. Use real PC and mobile PWA surfaces, concise labels, and an explicit supported next action. Keep deeper implementation and release detail in linked resources and contracts.

## References

- [Google AI search guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide)
- [Canonical URL guidance](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)
- [Search Console and Analytics measures](https://developers.google.com/search/docs/monitor-debug/google-analytics-search-console)
- [OpenAI search and training crawler controls](https://developers.openai.com/api/docs/bots)
