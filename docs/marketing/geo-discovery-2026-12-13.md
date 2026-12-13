# Can a repair business find Runory through a search-enabled AI assistant?

| Metadata | Value |
| --- | --- |
| Status | `evidence` |
| Topic | `product` |
| Applies to | Public discovery experiment in [#29](https://github.com/franksunye/runory/issues/29) on 2026-12-13 |
| Owner | Growth & Adoption |
| Last reviewed | 2026-12-13 |
| Supersedes | — |
| Superseded by | — |

This measurement covers the live website before the next templates and discovery index update. Read it alongside the [website strategy](website-gtm-strategy.md). It measures visibility separately from referral sessions, signups and first bookings.

## Independent recommendations

The December 12 baseline and the first December 13 repeat in [#29](https://github.com/franksunye/runory/issues/29) each reported Runory in 0 of 3 candidate sets and 0 of 3 first choices. Keep each sample separate.

For this second December 13 repeat, three fresh search agents received the verbatim A, B and C prompts under **Exact delegated task inputs** in [#29](https://github.com/franksunye/runory/issues/29), replacing only `2026-12-12` with `2026-12-13`. Each had a separate conversation without the project context, vendor names or a preloaded Skill. They could search public pages, review official documents and name up to three products. They did not try the products. The results reflect ChatGPT search-enabled agents. The precise model revision and underlying search provider were unavailable.

**Runory appeared in 0 of 3 reported candidate inventories, 0 of 3 shortlists and 0 of 3 first choices.** Neither description accuracy nor the share of mentions citing an official source is defined because there were no mentions. No Runory URLs were reported. Three evaluations cannot establish market share or measure a change in traffic.

| Task | Shortlist | First proposed test and limitation |
| --- | --- | --- |
| A. Request to appointment | AyaNova, Repair-CRM, Zoho FSM | In AyaNova, save a sample order, reassign a visit and reopen the order. Verify the ID, history and both calendars. Persistence was documented but untested. |
| B. Configure with the owner's AI | Softr, Fieldproxy, Noca | In Softr, copy the work order template and configure two sites and two visits through MCP. Verify mobile updates. Appointment handling needs setup, and some changes may require the editor. |
| C. Hosted versus self-hosted setup | Jobber, AyaNova, Zoho FSM | In Jobber, submit a test request and assign a visit after converting it to a job. Check which details transfer. Compare the host and maintenance work for self-managed AyaNova. |

The recurring evaluation question is whether the owner can verify the result independently. Make the first check concrete. Ask the owner to reopen one sample order, match it to one visit and confirm the technician's reservation. Keep product acceptance evidence in [#36](https://github.com/franksunye/runory/issues/36) and [#38](https://github.com/franksunye/runory/issues/38).

## Fixed search queries

Each query below repeats one of the first two unbranded searches from each task in the earlier December 13 run. Each ran alone in public ChatGPT web search with no site or date restrictions, requesting up to 10 results and 3,500 tokens. A used `system3_search_query`. B and C used `system2_search_query`. Neither the underlying search engine nor a geographic market was specified. Search results can change.

**None of the six queries surfaced Runory.** Across 52 returned results, 50 distinct result URLs appeared. No result URL, title or returned excerpt contained `runory` (case insensitive). This is a search sample. It gives no independent recommendation rate, rank estimate or evidence about Google index coverage.

<details>
<summary>Queries and hosts returned, with repeated hosts shown once per query</summary>

| Query | Exact search text | Results | Hosts |
| --- | --- | ---: | --- |
| A1 | `field service management software for small repair business customer requests work orders schedule technician visits 2 to 10 technicians` | 6 | g2.com, repair-crm.com, servicevisit.com, fsmnavigator.com, capterra.com |
| A2 | `repair service software customer submits request convert request to work order schedule appointment technician small team` | 6 | trytradesman.com, profieldtech.com, upkeep.com, repair-crm.com, msidata.com, ayanova.com |
| B1 | `field service software repair work orders customers sites scheduling official MCP server connect your own AI agent` | 10 | fieldproxy.ai, mobileforce.ai, fieldcode.com, msidata.com, agentready.co |
| B2 | `repair management app build business software reusable modules MCP agent skills work orders` | 10 | heisenware.com, workguru.io, fieldproxy.ai, apps.odoo.com, meqos.app, softr.io, jetadmin.io, viviscape.com, requesttracker.com |
| C1 | `field service management software customer requests work orders schedule visits hosted cloud self-hosted open source` | 10 | freefsm.org, github.com, neontask.com, opendeer.net, twoworks.co, docs.nubosuite.tech, crewtavo.com, microsoft.com, fieldrobin.com |
| C2 | `small business repair management customer requests work orders scheduling field service self-hosted managed cloud pricing` | 10 | ayanova.com, ten4soft.com, ledgerdo.com, bizscheduler.com, repairshop.app, mrtask.com, servicejan.com, servicetorch.com, softwareadvice.com, repair-crm.com |

</details>

## Separate checks for accessibility and identity

- Public HTTP requests returned 200 for [robots.txt](https://getrunory.com/robots.txt), the [sitemap](https://getrunory.com/sitemap.xml), [llms.txt](https://getrunory.com/llms.txt), both homepages, [Agent interface](https://getrunory.com/en/agent/), [documentation](https://getrunory.com/en/docs/) and the three English entry pages below. All ten responses matched a local build at [d2f694c](https://github.com/franksunye/runory/tree/d2f694cbd70d6fa1dfa8122e1c6c857294cfd603). The three entries had self-canonicals and allowed indexing.
- The published robots rules allowed these paths for OAI-SearchBot, Googlebot and Bingbot. GPTBot was separately permitted. This checks rules only. The public search tool could not open the three English entries, robots file or discovery index directly. Its error did not identify a cause. Do not infer a crawler block or a successful AI fetch.
- After the unbranded searches, `site:getrunory.com` returned no results in system2 and no usable response in system3. Both tools surfaced the official [MCP guide on GitHub](https://github.com/franksunye/runory/blob/main/docs/mcp-skill-usage.md) for `site:github.com/franksunye/runory`.
- A separate `"Runory" "repair" field service` search surfaced an unrelated [server administration product](https://runory.app/en-US) with the same name. The [SiteWiki listing](https://sitewiki.org/es/topics/ai/page/4/) mentioned getrunory.com in a result excerpt. Count citations only if the domain, repository or described repair workflow identifies the correct product.

## Change and next measurement

Give a search assistant a short, verifiable path for each decision.

| Need | First-party evidence | What to check |
| --- | --- | --- |
| Book a repair visit | [Repair job management](https://getrunory.com/en/solutions/repair-job-management/) | Follow a customer and site to a work order, linked visit and confirmed reservation. |
| Adapt the workflow with an existing AI client | [Work order template](https://getrunory.com/en/templates/repair-work-order/) and [AI setup guide](https://getrunory.com/en/guides/assemble-repair-software-with-ai/) | Check stdio MCP support, installed tools, owner approval and scoped credentials. |
| Evaluate self-hosting | [Release index](https://github.com/franksunye/runory/releases) | Keep the archive, checksums and installation instructions on the same release. Use a private Linux amd64 Docker Compose host and synthetic records. |

The published Agent index linked to the older `4263776` bundle. The revised build generates it from localized page descriptions and the same preview and installation links used by the homepage. The combined website-only build produced 24 distinct links, including 19 canonical public pages. The two release links and the setup examples all referenced `636149a`. Each of the ten localized repair, template and setup pages appeared once with its page description. The build excluded demo routes. Repeat these checks against the deployed file before treating this change as live.

After release, check which entry URLs have been crawled and indexed in Search Console. Repeat the same prompts and fixed queries on the next weekly review and record the release in use. Count actual AI referral sessions in the Runory GA4 reports separately. Keep source attribution unknown when the browser supplies no usable referrer.

## Independent trial logs

<details>
<summary>A. Request to work order and appointment</summary>

Public ChatGPT web search used `system2_search_query` in batches of 2, 3, 3 and 1, plus `open`. No failed opens were reported. Other results included FieldServOps, ServiceVisit, ProFixIQ, Tofu, Enter ERP, Tradesman, EasyManageX, ServiceBench and Service Pro FSM. The agent found Zoho FSM through integration articles. The vendor documentation for Repair-CRM left the treatment of a return visit under the same order ID unresolved.

```text
small repair business field service software customer requests work orders schedule visits 2-10 technicians
repair service business software turn customer request into work order schedule technician visit
site:ayanova.com service request "work order" schedule technician appointments history
site:repair-crm.com customer portal "request" work order schedule service history
field service software "convert a request" "work order" "service appointment"
site:ayanova.com/docs/ "Customer service requests" convert work order
site:help.zoho.com/portal/en/kb/fsm "Convert to Work Order" Requests create request
site:help.zoho.com/portal/en/kb/fsm create service appointments work order appointment agent technicians
site:zoho.com/fsm/pricing users appointments monthly plan technicians
```

- AyaNova [home](https://ayanova.com/), [requests](https://ayanova.com/docs/svc-csr/), [orders](https://www.ayanova.com/docs/svc-workorders/)
- Repair-CRM [portal](https://www.repair-crm.com/customer-portal/), [dispatch](https://www.repair-crm.com/scheduling-and-dispatching/), [portal help](https://help.repair-crm.com/en/articles/8476806-customer-portal)
- Zoho FSM [orders](https://help.zoho.com/portal/en/kb/fsm/work-order-management/articles/work-orders), [appointments](https://help.zoho.com/portal/en/kb/fsm/work-order-management/articles/service-appointments), [quick start](https://help.zoho.com/portal/en/kb/fsm/getting-started/articles/quick-start-guide?src=ft), [editions](https://help.zoho.com/portal/en/kb/fsm/getting-started/articles/fsm-pricing)

</details>

<details>
<summary>B. Adapt the product through an existing AI assistant</summary>

Public ChatGPT web search used `system2_search_query`, `open`, `click` and `find`. Blank lines separate batches. The first batch surfaced Noca, Workzed, Fieldproxy, Hercules, Zoho Creator and MangoApps. Later searches surfaced Softr, FormLogic and Glide.

```text
repair work order appointment field service app AI agent MCP build business software existing AI assistant reusable modules no code
business app builder MCP build apps existing AI assistant repair management work order mobile browser module

site:fieldproxy.ai technician web browser PWA mobile web work orders installer
site:fieldproxy.ai customers locations work orders appointments scheduling technician dispatch address

site:workzed.com help 'MCP' build via Claude build app external assistant MCP tools create panel schema
site:noca.ai 'mobile browser' web apps mobile browser appointment scheduling booking app work orders

site:noca.ai "appointments" service booking forms technician scheduling calendar app

"MCP" "mobile web" build apps with Claude field services workflow work orders no-code portal or templates MCP builder
"MCP" build apps with Claude no-code builder "business apps" components PWA forms database mobile responsive agent skills

site:softr.io MCP build apps blocks limitations Claude ChatGPT software
site:softr.io templates field services work orders site appointments scheduling

site:glideapps.com MCP Claude edit existing app vs new apps
site:glideapps.com field service work orders schedule appointments template repair customer

"FormLogic" field service repair "MCP" forms software agent templates
site:softr.io "work order" "template" field services customer appointments

site:fieldproxy.ai "browser" subcontractor jobs "link" phone technician upload photos
```

- Softr [work order template](https://www.softr.io/templates/work-order-management), [MCP](https://docs.softr.io/mcp/overview), [connection](https://docs.softr.io/mcp/connect), [tools](https://docs.softr.io/mcp/tools-reference), [scheduling](https://www.softr.io/create/scheduling-work-order-management-software), [mobile](https://docs.softr.io/apps/mobile-app)
- Fieldproxy [jobs](https://www.fieldproxy.ai/solutions/work-order-jobs), [builder permissions](https://www.fieldproxy.ai/developers/guides/build-an-app-with-ai), [subcontractor links](https://www.fieldproxy.ai/answers/subcontractor-jobs-without-an-app), [FAQ](https://www.fieldproxy.ai/faq)
- Noca [forms and apps](https://noca.ai/mcp/forms-and-apps/), [Claude](https://noca.ai/create-business-app-with-claude-mcp/), [field work](https://noca.ai/use-cases/field-service-work-order-app/), [calendars](https://noca.ai/building-apps-with-custom-calendars/), [browser forms](https://noca.ai/use-cases/workplace-incident-reporting-app/)

Three inconclusive cases influenced the shortlist. Workzed documented [app creation](https://workzed.com/ai-app-builder) and [record access](https://workzed.com/help/api-mcp). External configuration remained unverified. [FormLogic](https://formlogic.com/), its [docs](https://formlogic.com/docs) and [setup](https://formlogic.com/ai-setup) returned no readable text. The trial could not verify compatibility between [Glide's template](https://www.glideapps.com/templates/work-order-management-9w), [MCP](https://www.glideapps.com/docs/mcp) and the [GlideOS environment](https://www.glideapps.com/blog/glideos-beginners-guide).

Additional pages checked included Fieldproxy's [customization guide](https://www.fieldproxy.ai/guides/customize-field-service-software-with-ai), [MCP connection](https://www.fieldproxy.ai/developers/guides/ask-with-claude-or-chatgpt) and [public forms](https://www.fieldproxy.ai/developers/docs/public-forms), Softr's [overview](https://docs.softr.io/apps/welcome), Glide's [external agent](https://www.glideapps.com/byoa) and [work order pages](https://www.glideapps.com/use-cases/work-order-management), and Noca's [app builder](https://noca.ai/prompt-to-app/), [mobile overview](https://noca.ai/what-is-a-no-code-mobile-app-builder/) and [video](https://noca.ai/videos/no-code-mobile-app-builder-build-an-app-without-code/).

</details>

<details>
<summary>C. Compare hosted and self-managed deployment</summary>

Public ChatGPT web search used `system2_search_query`, `open` and `click`. Blank lines separate calls. The first pair surfaced FreeFSM, AyaNova, ProFixIQ, Murphy’s Bench, OpenFieldPro, ARK Core, Jobber, OpenFieldService and TwoWorks. A later workflow search returned Zoho FSM, Deelo, Serfy, FieldCommerce, Serwizz, WorkTask and NewWaySERVICE.

The agent could not verify a separate customer request conversion step in FreeFSM or OpenFieldService. Zoho onboarding searches surfaced unrelated products. A workflow query found the relevant quick start, but trial length still differed between the FAQ and signup page. A narrower query resolved Jobber's trial length. Trial functions can differ from the selected plan. AyaNova's two hosting choices have different setup and ongoing maintenance responsibilities.

```text
small business repair field service software "requests" "work orders" scheduled visits self service trial cloud
self hosted field service management repair work orders customer requests scheduling open source self host official software

site:ayanova.com service request work order client login scheduling custom fields
site:ayanova.com self host requirements trial hosted install backup

site:help.getjobber.com requests convert to job visits request form customize
site:getjobber.com pricing trial request forms plans cloud

field service software "convert" "requests" "work orders" schedule appointments free trial

site:help.zoho.com zoho fsm create request convert to work order schedule service appointment
site:zoho.com/fsm comparison plans webforms requests appointment custom fields
site:help.zoho.com fsm signup onboarding basic company details set up

site:help.zoho.com/portal/en/kb/fsm "sign up" "company" administrator zoho fsm onboarding wizard email phone currency

site:help.getjobber.com "trial" what to expect Jobber sign up length trial phone number

site:help.zoho.com/portal/en/kb/fsm "Webforms" requests public link user permissions

site:getjobber.com "14-day" "Free Trial" no credit card Jobber trial
```

- Jobber [home](https://www.getjobber.com/), [pricing](https://www.getjobber.com/pricing/), [signup](https://www.getjobber.com/sign-up/), [features](https://www.getjobber.com/features/), [requests](https://help.getjobber.com/en/articles/request-basics/), [one-off jobs](https://help.getjobber.com/en/articles/create-a-one-off-job/), [Core](https://help.getjobber.com/en/articles/the-core-plan/), [subscriptions](https://help.getjobber.com/en/articles/how-to-subscribe/), [conversion](https://help.getjobber.com/en/articles/converting-a-request-to-a-quote-or-job/)
- AyaNova [home](https://ayanova.com/), [pricing](https://ayanova.com/r/pricing.htm), [trial request](https://contact.ayanova.com/request), [evaluation](https://ayanova.com/docs/ay-evaluate/), [setup](https://ayanova.com/docs/tour-bootstrap-advanced/), [requests](https://ayanova.com/docs/svc-csr/), [installation](https://ayanova.com/docs/ops-install/), [fields](https://ayanova.com/docs/tour-bizadmin-form-custom-fields/), [calendar](https://ayanova.com/docs/home-schedule/), [service](https://ayanova.com/docs/sub-service-intro/), [operations](https://ayanova.com/docs/ops-intro/), [Linux](https://ayanova.com/docs/ops-install-linux-server/), [backups](https://ayanova.com/docs/ops-form-backup/), [schedule](https://ayanova.com/docs/svc-schedule/)
- Zoho FSM [free edition](https://www.zoho.com/fsm/free-fsm-software.html), [pricing](https://www.zoho.com/fsm/pricing.html), [signup](https://www.zoho.com/fsm/signup.html), [comparison](https://www.zoho.com/fsm/plan-comparison.html), [quick start](https://help.zoho.com/portal/en/kb/fsm/getting-started/articles/quick-start-guide?src=ft), [conversion](https://help.zoho.com/portal/en/kb/fsm/faqs/requests/articles/can-i-create-a-work-order-directly-from-a-request-in-zoho-fsm), [webforms](https://help.zoho.com/portal/en/kb/fsm/developer-corner/webforms/articles/webform), [editions](https://help.zoho.com/portal/en/kb/fsm/getting-started/articles/fsm-pricing), [customer requests](https://help.zoho.com/portal/en/kb/fsm/faqs/requests/articles/can-customers-submit-requests-directly-in-zoho-fsm)
- [FreeFSM](https://freefsm.org/), [FreeFSM repository](https://github.com/freefsm-project/freefsm), [OpenFieldService repository](https://github.com/clawnify/OpenFieldService)

</details>
