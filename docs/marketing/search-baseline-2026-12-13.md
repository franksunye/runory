# Runory search baseline — 13 December 2026

| Metadata | Value |
| --- | --- |
| Status | `evidence` |
| Topic | `product` |
| Applies to | getrunory.com before the second template rollout, 2026-12-13 |
| Owner | Product |
| Last reviewed | 2026-12-13 |
| Supersedes | — |
| Superseded by | — |

This snapshot checks the [website discovery contract](website-gtm-strategy.md#technical-discovery-contract) for [#29](https://github.com/franksunye/runory/issues/29). The live site exposed **66 distinct pages eligible for crawling**. Only Google Search Console can confirm which URLs Google chose to index.

## Public website

The audit fetched [robots.txt](https://getrunory.com/robots.txt), [sitemap.xml](https://getrunory.com/sitemap.xml) and each listed page from the public HTTPS origin at 11:59–12:00 UTC. These are initial HTTP responses and static HTML, with no sign-in, cookies, JavaScript or redirects followed. The sitemap was unchanged when fetched again after the page checks.

| Check | Result |
| --- | --- |
| Discovery | Both files returned 200. Robots advertised the same sitemap. All 33 English and 33 Chinese URLs returned 200, allowed Googlebot and had no exclusion in response headers or HTML. |
| Page identity | All 66 had one self-referencing canonical, matching Open Graph URL, reciprocal `en` and `zh-CN` links, and English `x-default`. |
| Content | Each had a unique title, description and H1. JSON-LD parsed on all 66 pages. Rich-result eligibility remains untested. |
| Internal reach | Per language, the homepage linked directly to 15 other pages. The remaining 17 took two hops. No orphan URLs were found. |
| Exclusions | The four localized public Demo and tour URLs returned 200 with `noindex, follow` and were absent from the sitemap. Cloud login carried `noindex, nofollow`. The protected Demo redirected to Vercel sign-in. |
| Routing | The root returned 307 to `/en/` in this request. The English template without its trailing slash returned 308 to the canonical URL. Both template directories redirected temporarily to their one localized work order template. A missing test path returned 404 with `noindex`. |

Count distinct same-language source pages with at least one link, excluding self-links and discarding query strings and fragments. The same counts applied in each language. The main column includes only links inside `<main>`.

| Homepage destination | All sources | Main sources |
| --- | ---: | ---: |
| [Manage a repair job](https://getrunory.com/en/solutions/repair-job-management/) | 6 | 6 |
| [Use the work order template](https://getrunory.com/en/templates/repair-work-order/) | 32 | 15 |
| [Set up a workflow with an AI agent](https://getrunory.com/en/guides/assemble-repair-software-with-ai/) | 12 | 12 |

### Host checks before remediation

- Cloud advertised a separate 64-URL sitemap. Its English homepage, repair solution, template and assembly guide each allowed indexing and declared their own Vercel URLs as canonical. These copies could compete with the public website. Actual duplicate indexation remains unknown. Recheck Cloud marketing metadata and sitemap after deployment, keeping sign-in and workspace navigation on Cloud.
- Google Public DNS and Cloudflare DNS both returned NXDOMAIN for `www.getrunory.com`. An HTTP request for the English repair template returned 200 with its HTTPS canonical. Verify both variants after any edge changes. A successful redirect should retain the requested path and query string and end at the matching HTTPS page.

## Search Console measurement

Use the [getrunory.com domain property](https://search.google.com/search-console?resource_id=sc-domain%3Agetrunory.com). Keep property totals separate from query rows. Record unavailable or processing values as unknown. A page with no impressions can still be indexed.

| Report | Baseline capture |
| --- | --- |
| Web search | Use 13 November–10 December 2026 and compare with 16 October–12 November if available. Capture unfiltered clicks, impressions, CTR and average position with exact report dates. |
| Indexing | Capture the report date, indexed and excluded counts, main exclusion reasons and sitemap status, discovery count and last read. Distinguish all known URLs from the submitted sitemap. |
| URL Inspection | Check the English homepage, solution, work order and setup guide, then their Chinese equivalents. Save the indexed verdict, crawl time and Google-selected canonical. A live test alone cannot establish indexation. |
| Nonbrand searches | Review disclosed query rows excluding `runory` and `getrunory` case-insensitively. Check the landing page for each relevant phrase. Do not reconstruct property totals by adding visible query rows. |

## Search opportunities to test

These are hypotheses based on results for English task searches on 13 December. The linked examples show the type of answer a buyer can already find. They provide no estimate of Runory rankings, query volume or achievable traffic.

| Priority and query | Existing search example | Runory action and evaluation |
| --- | --- | --- |
| 1 · `repair work order template`, `plumbing work order template` | [Jobber](https://www.getjobber.com/free-tools/work-order-template/plumbing/) offers a fillable work order. | Keep the existing template URL. Put the reusable fields and filled example together. Check template visits, copied briefs and sample work orders opened. |
| 2 · `field service report template`, `technician service report` | [ServiceTitan](https://www.servicetitan.com/templates/construction/field-service-report) offers a report with review and completion details. | Separate after-visit documentation from pre-visit work orders. Test a printable report plus a redacted example, with links back to the originating job. Measure its own landing-page clicks and evaluation events. |
| 3 · `plumbing dispatch checklist`, `service call intake form` | [GoPlumber](https://www.goplumber.co/resources/plumbing-dispatch-checklist) covers readiness before dispatch. | Test a checklist on the existing solution page before creating another template. Include one missing-access example that needs a human decision. Check relevant queries and transitions to the template. |
| 4 · `field service MCP scheduling`, `AI agent work order setup` | [Fieldproxy](https://www.fieldproxy.ai/mcp/dispatch-and-scheduling) pairs requests with tools. | Keep the assembly guide. Show a verified version, transport and permission boundary, one approval and a read-back of the reservation. Check guide landings and follow-through to the supported release. |

Review the same Web report weekly. For pages with little exposure, inspect the indexed version first. For pages with impressions but few clicks, compare the query with the page promise. For visits with little evaluation, test the next action on the page. Compare only consented events in the [website measurement plan](website-gtm-strategy.md#runory-web-measurement) and avoid assigning a specific Cloud appointment to a search query.
