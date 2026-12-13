# Runory weekly acquisition and activation review

| Metadata | Value |
| --- | --- |
| Status | `active` |
| Topic | `product` |
| Applies to | Runory Web, public website and hosted Cloud |
| Owner | Product / Engineering |
| Last reviewed | 2026-12-13 |
| Supersedes | — |
| Superseded by | — |

Use the [website strategy](website-gtm-strategy.md#measurement-and-decisions) and the existing **Runory · PLG funnels** exploration. The weekly question is which step to improve and what evidence would change that decision.

## Weekly scorecard

Copy the table into the review. Record the two date ranges, data cutoff, releases and exclusions. Use complete Monday–Sunday weeks in the property's Pacific time zone. Exclude the December 13, 2026 rollout day, when [the first page view could repeat](https://github.com/franksunye/runory/pull/85). Start each new measure with its first full week after release.

Use `—` for missing, delayed, suppressed or partial data. Enter zero only for a verified zero. Keep QA, synthetic and staff activity out of the business counts. Record any known traffic that could not be separated.

| Measure | Source and scope | Week | Prior |
| --- | --- | --- | --- |
| Google impressions / clicks | Search Console, Web, domain total. Review landing pages and nonbrand queries separately. | — | — |
| Landing sessions | GA4, `getrunory.com`, by landing page and session source / medium. Report search and known AI referrals separately. | — | — |
| Template viewers / Demo visitors / sample order viewers | Website evaluation, active users at `view_template` / `demo_start` / `demo_view_work_order`. Break out the template path. | — | — |
| Worksheet actions | Count successful `copy_blank_form` and `print_form_click` separately by template path. A print click also includes canceled dialogs. | — | — |
| Cloud link clicks | Website event count for `cloud_click`, split by source path ending in `/templates/repair-work-order/` or `/demo/tour/`. | — | — |
| Referred login views | Cloud `page_view` count on `/en/login/` or `/zh/login/` with page referrer `https://getrunory.com/`. | — | — |
| Registration / starter installation / first visit scheduled | Cloud activation, active users at `sign_up` / `template_installed` / `first_visit_scheduled`. | — | — |
| Verified independent activations | [#36](https://github.com/franksunye/runory/issues/36) evidence of a new user saving a real work order and scheduling its first visit without staff setup. | — | — |
| Businesses returning to real work | [#32](https://github.com/franksunye/runory/issues/32) authorized aggregate evidence of repeated business operations. | — | — |

## Read the gaps

- Filter website activity to `getrunory.com` and Cloud activity to `runory.vercel.app`. Each origin has separate consent and cookies. Never divide Cloud registrations by website clicks or assign an appointment to a search query. An AI referral alone cannot establish a recommendation.
- Both saved funnels allow entry at later steps. For a progression rate, use a closed sequence on **one host** over the same dates. Divide users who completed that sequence by users who entered its first step. Show both counts. Leave the rate blank if the denominator is zero. For example, compare `view_template` → `cloud_click` on the repair template with `demo_complete` → `cloud_click` on the guided tour. Direct Cloud entry does not require a Demo.
- If few visitors try the Demo, compare templates by page path and locale. The template directory records a page view only. `copy_agent_prompt` measures a successful AI brief copy. If few visitors reach Cloud, check the login destination, referrer and separate consent before changing a call to action.
- If few owners schedule a first visit, check starter setup and dispatch. The [server check](../../apps/cloud/src/lib/cloud-measurement-server.ts) requires an eligible owner, customer, matching site, technician and confirmed conflict-free reservation. Verify independent use separately. One browser can use multiple workspaces. Returning `login` events and extra `workspace_created` events do not establish activation.

Close each review with one observed drop, one action, the owner and the next measurement date. Link aggregate evidence only. Keep account identifiers, raw URLs and customer records out of the review.
