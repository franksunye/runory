"""Public product scope and evaluation guidance, shared by both language editions."""

from html import escape
from urllib.parse import quote

from homepage import INSTALL, PREVIEW, PREVIEW_COMMIT, REPO

SOURCE = f"{REPO}/blob/main"
CONTACT = "support@visutry.com"


def actions(*links):
    anchors = "".join(f'<a href="{escape(url)}">{escape(label)}</a>' for url, label in links)
    return f'<div class="action-links">{anchors}</div>'


def section(heading, *blocks, anchor=""):
    attr = f' id="{escape(anchor)}"' if anchor else ""
    return f'<section{attr}><h2>{escape(heading)}</h2>{"".join(blocks)}</section>'


def paragraph(text):
    return f"<p>{escape(text)}</p>"


def bullets(*items):
    return "<ul>" + "".join(f"<li>{escape(item)}</li>" for item in items) + "</ul>"


def grid(*articles):
    return '<div class="card-grid">' + "".join(
        f"<article><h3>{escape(heading)}</h3>{content}</article>" for heading, content in articles
    ) + "</div>"


def inquiry(zh):
    if zh:
        subject = "Runory 商业咨询"
        body = "公司：\n服务行业：\n优先流程：\n团队规模：\n预期时间："
    else:
        subject = "Runory Commercial Inquiry"
        body = "Company:\nService industry:\nPriority workflow:\nTeam size:\nExpected timeline:"
    return f"mailto:{CONTACT}?subject={quote(subject)}&body={quote(body)}"


def pages(lang):
    zh = lang == "zh"

    def t(en, cn):
        return cn if zh else en

    def local(path, en, cn):
        return f"/{lang}/{path}/", t(en, cn)

    def doc(path, en, cn, *, preview=False):
        source = f"{REPO}/blob/{PREVIEW_COMMIT}" if preview else SOURCE
        return f"{source}/{path}", t(en, cn)

    def pack(slug, en, cn, summary, translation):
        label = t(en, cn)
        manifest = doc(f"catalog/packs/{slug}-pack/manifest.yaml", f"{en} manifest", f"查看{cn}清单",
                       preview=slug in {"fsm", "sales-quote"})
        return label, paragraph(t(summary, translation)) + actions(manifest)

    def plan(name, price, minutes, audience, scope):
        if price is None:
            terms = t("Custom price and minutes", "价格与通话分钟数按需定制")
        else:
            terms = t(f"From ${price}/month · {minutes} included minutes", f"${price}/月起，含 {minutes} 分钟")
        return name, paragraph(terms) + paragraph(audience) + paragraph(scope)

    preview = (PREVIEW, t("Self-hosted engineering preview", "自托管工程预览版"))
    repo = (REPO, t("Runory on GitHub", "Runory 源码仓库"))
    packs = local("packs", "Explore business packs", "查看业务包")
    pricing = local("pricing", "Commercial plans", "商业套餐")
    voice = local("voice", "Voice intake scope", "语音接单验证范围")
    security = local("security", "Security and reporting", "安全与漏洞报告")
    repair = local("templates/repair-work-order", "Repair work order template", "维修工单模板")
    demo = local("demo", "Explore demo", "体验演示")

    return {
        "open-source": (
            t("Open source and self-hosting | Runory", "开源与自托管｜Runory"),
            t("Explore Runory’s Apache 2.0 source code, inspect the pack catalog and evaluate field service and quotes on your own Linux host.",
              "查看 Runory 的 Apache 2.0 开源代码、业务包清单及架构文档，在自己的 Linux 主机上试用现场服务与销售报价功能。"),
            t("Runory is open source", "Runory 是开源软件"),
            t("Runory publishes its source code under the Apache License 2.0. You can inspect how a work order moves through the system and try the published engineering preview on your own hardware.",
              "Runory 源代码采用 Apache License 2.0。你可以查看一张工单在系统里如何流转，也可以在自己的设备上试用已发布的工程预览版。"),
            actions(repo, doc("LICENSE", "Read the Apache 2.0 license", "阅读 Apache 2.0 许可证"))
            + section(
                t("Try the published build", "试用已发布的版本"),
                paragraph(t("The self-hosted engineering preview includes Field Service Management and Sales Quote. Run a single instance on Linux amd64 with Docker Compose. The database and attachments stay on the host. The local owner can evaluate these workflows without a Runory Cloud account.",
                            "自托管工程预览版包含现场服务管理和销售报价。你可以在 Linux amd64 主机上用 Docker Compose 运行单个实例，数据库和附件保存在本机。负责人在本地试用这两项功能，无需 Runory Cloud 账号。")),
                paragraph(t("Use sample data in a private environment. Check the release inventory for the exact pack versions and installation instructions. The main branch can contain work that has yet to ship in a release.",
                            "请在私有环境中使用示例数据。具体业务包版本和安装步骤以发布包随附的清单和指南为准。主分支可能包含尚未发布的功能。")),
                actions(preview, (INSTALL, t("Agent installation guide", "智能体安装指南"))),
            )
            + section(
                t("Follow a change through the code", "了解业务流程如何执行"),
                grid(
                    (t("Business definitions", "业务定义"),
                     paragraph(t("Read the manifests to see which modules, views and permissions a pack brings to a workspace.",
                                 "查看清单，了解每个业务包为工作区带来了哪些模块、视图和权限。"))
                     + actions(packs)),
                    (t("Runtime", "运行时"),
                     paragraph(t("Trace a command from its entry point through authorization and validation to the business record and audit trail.",
                                 "从指令入口开始，了解系统如何检查权限、校验输入、更新业务记录并留下审计记录。"))
                     + actions(doc("docs/architecture/overview.md", "Architecture overview", "架构概览"))),
                    (t("Module development", "开发模块"),
                     paragraph(t("Use the SDK guide to define and validate a module, then review the contribution process before submitting a change.",
                                 "按 SDK 指南定义并验证模块，提交改动前可先阅读贡献指南。"))
                     + actions(doc("docs/sdk-module-development.md", "Module SDK guide", "模块 SDK 指南"),
                               doc("CONTRIBUTING.md", "Contributing", "贡献指南"))),
                ),
            )
            + section(
                t("Planning a rollout?", "准备正式部署？"),
                paragraph(t("For managed hosting, upgrades or implementation support, confirm availability and scope separately. Report suspected vulnerabilities through the private channels in our security policy.",
                            "如需托管、升级或实施支持，请单独确认可用性和服务范围。若发现疑似漏洞，请按安全政策通过私密渠道报告。")),
                actions(pricing, security),
            ),
        ),
        "security": (
            t("Security, preview scope and vulnerability reporting | Runory", "安全、预览范围与漏洞报告｜Runory"),
            t("Review Runory’s preview limits, workspace permissions, audit and rollback scope, and how to report a suspected vulnerability privately.",
              "了解 Runory 工程预览版的使用限制、工作区权限、审计和回滚范围，以及如何私下报告疑似安全漏洞。"),
            t("Security and vulnerability reporting", "安全与漏洞报告"),
            t("Evaluate the engineering preview in a private environment with synthetic data. Keep it off the public internet and keep customer records, regulated data and critical workloads out of the preview.",
              "请在私有环境中使用模拟数据评估工程预览版。避免将实例暴露在公网，也请勿导入真实客户资料、受监管数据或用于关键生产业务。"),
            section(
                t("Report a vulnerability privately", "通过私密渠道报告漏洞"),
                paragraph(t("Use GitHub’s private vulnerability reporting or a private security advisory for this repository. Never include vulnerability details in a public issue, discussion or pull request.",
                            "请使用 GitHub 的私密漏洞报告功能，或在本仓库创建私密安全公告。请勿在公开的 Issue、讨论或拉取请求中披露漏洞细节。")),
                bullets(
                    t("Describe the impact, affected component, version or commit, deployment mode and permissions needed.",
                      "说明影响、涉及的组件、版本或提交、部署方式，以及复现所需的权限。"),
                    t("Provide minimal reproduction steps. Remove credentials and personal or customer data from any logs and screenshots.",
                      "附上最少的复现步骤。请从日志和截图中去除凭据、个人信息和客户数据。"),
                    t("If private reporting is unavailable, use the repository owner’s GitHub profile to request a secure channel. Leave technical details out of the initial message.",
                      "如果无法使用私密报告功能，请通过仓库所有者的 GitHub 主页联系对方，先索取安全联系方式。首次联系时请勿发送技术细节。"),
                ),
                actions((f"{REPO}/security", t("GitHub Security", "前往 GitHub 安全页面")),
                        doc("SECURITY.md", "Security policy", "安全政策"),
                        (REPO.rsplit("/", 1)[0], t("Repository owner", "仓库所有者主页"))),
            )
            + section(
                t("Versions and response times", "修复范围与响应时间"),
                paragraph(t("Maintainers aim to acknowledge valid reports within five business days. This is a target. The preview carries no production service level agreement. Fixes target the latest code on main and, where applicable, the most recent release. Older previews have no guaranteed backports.",
                            "维护者会争取在五个工作日内确认收到有效报告，预览期间的实际响应时间可能有所不同。工程预览版不提供生产环境服务等级协议。安全修复面向主分支的最新代码，适用时也会覆盖最近的发布版本。较早的预览版不保证获得修复。")),
            )
            + section(
                t("What to check before granting access", "授权前需要核对的事项"),
                grid(
                    (t("Sign-in and permissions", "登录与权限"),
                     paragraph(t("The local owner signs in with a one-time code and keeps it private. Before a team rollout, review membership, roles and each agent’s permissions. Multi-user sign-in needs separate email configuration and testing.",
                                 "本地负责人使用一次性验证码登录，请妥善保管验证码。团队使用前应核对工作区成员、角色和各智能体的权限。多人登录需要单独配置和测试邮件服务。"))),
                    (t("Business actions", "业务操作"),
                     paragraph(t("Review the checks and confirmations for each command. Use the audit history to verify who performed a recorded action and when.",
                                 "逐项核对业务指令的校验和确认要求。通过审计记录查看已记录操作的执行者和执行时间。"))),
                    (t("Recovery", "恢复范围"),
                     paragraph(t("Extension rollback reverts the latest version of a workspace extension. It cannot undo arbitrary record changes or recall sent messages. Keep separate backups of the database and attachments and test a restore.",
                                 "扩展回滚仅撤销工作区扩展的最新版本，无法撤销任意业务记录变更或收回已发送的消息。请单独备份数据库和附件，并验证恢复流程。"))),
                ),
                actions(doc("docs/agent-operations.md", "Extension changes and rollback", "扩展变更与回滚"),
                        doc("docs/admin-governance.md", "Permissions, audit and export", "权限、审计与导出")),
            ),
        ),
        "pricing": (
            t("Service plans and pricing from $449/month | Runory", "商业套餐与价格，每月 $449 起｜Runory"),
            t("Compare Runory’s Starter, Growth, Pro and Enterprise commercial plans, included minutes, implementation scope and third-party charges.",
              "比较 Runory 的 Starter、Growth、Pro 和 Enterprise 商业套餐，了解所含通话分钟数、实施范围和第三方费用。"),
            t("Service plans from $449/month", "商业套餐每月 $449 起"),
            t("These are starting prices for commercial service agreements. Confirm the workflow, integrations, deployment and support you need before choosing a plan. The self-hosted engineering preview is a separate evaluation option.",
              "以下是标准商业服务的起始价格。选择套餐前，请先确认所需流程、集成、部署和支持范围。也可以单独下载自托管工程预览版进行评估。"),
            section(
                t("Compare commercial plans", "比较商业套餐"),
                grid(
                    plan("Starter", "449", "1,000",
                         t("For a small team starting with one frequent request.",
                           "适合从一种高频服务需求起步的小团队。"),
                         t("Voice intake, core CRM, sales and field service, scheduling, SMS, service records and follow-up.",
                           "语音接单、基础客户管理、销售与现场服务、排期、短信、服务记录和后续跟进。")),
                    plan("Growth", "999", "3,000",
                         t("For a growing business connecting CRM, sales and field service.",
                           "适合需要打通客户管理、销售与现场服务流程的成长型企业。"),
                         t("End-to-end workflows, advanced reporting, higher automation volume and priority onboarding.",
                           "完整业务流程、高级报表、更高的自动化用量和优先上线支持。")),
                    plan("Pro", "2,499", "8,000",
                         t("For multiple teams, locations or service lines.",
                           "适合多团队、多地点或多业务线运营。"),
                         t("Advanced operations, higher usage, complex workflows and expanded support.",
                           "高级运营功能、更高用量、复杂业务流程和增强支持。")),
                    plan("Enterprise", None, None,
                         t("For complex deployments with specific integration or support needs.",
                           "适合有特殊集成或支持需求的复杂部署。"),
                         t("Scope enterprise integrations, custom workflows, deployment options and a service level agreement with the team.",
                           "与团队共同确定企业集成、定制流程、部署方式和定制服务等级协议。")),
                ),
                paragraph(t("Voice and SMS here describe commercial service options. Confirm provider availability and setup for your project. The engineering preview does not include a live phone line or an SMS service.",
                            "这里的语音和短信属于商业服务选项，服务商可用性及接入方式需要按项目确认。工程预览版不含真实电话线路或短信服务。")),
                actions(voice, preview),
                anchor="plans",
            )
            + section(
                t("What goes into a quote?", "报价由哪些部分组成？"),
                bullets(
                    t("The subscription covers the agreed Runory capabilities, including any agent and governance features selected for your workflow. The agreement sets rates for minutes beyond the allowance.",
                      "订阅费覆盖双方约定的 Runory 功能，包括所选的智能体和权限管理功能。超出套餐分钟数后的费率由商业协议约定。"),
                    t("Implementation is scoped separately for configuration, onboarding, data migration, integrations and rollout.",
                      "配置、上线辅导、数据迁移、系统集成和分阶段部署等实施工作单独核定。"),
                    t("Providers may charge separately for phone numbers, call minutes, SMS, AI models, payment processing and premium services. These costs may also be passed through.",
                      "电话号码、通话用量、短信、AI 模型、支付处理和其他增值服务可能由第三方另行收费，也可能按实际费用转付。"),
                ),
            )
            + section(
                t("Discuss a plan or a pilot", "咨询套餐或试点"),
                paragraph(t("A pilot can start with one workflow, such as turning a repair request into a scheduled visit. Compare response time, administrative effort and completion rates before expanding.",
                            "可以先试点一条流程，例如从接到报修到安排上门。对比试点前后的响应时间、人工处理耗时和完成率，再决定是否扩大范围。")),
                paragraph(t(f"Commercial inquiries currently go to {CONTACT}. The link opens a draft in your email app with space for your company, industry, workflow, team size and timing.",
                            f"商业咨询邮件目前发往 {CONTACT}。点击后可在邮件应用中填写公司、行业、优先流程、团队规模和预期时间。")),
                actions((inquiry(zh), t("Draft an inquiry", "撰写咨询邮件")), demo),
            ),
        ),
        "voice": (
            t("Voice intake from a test call to a work order | Runory", "语音接单，从模拟通话到工单｜Runory"),
            t("See how the Runory voice intake proof of concept uses Retell Test Audio to connect a call, service site, work order and confirmation email.",
              "了解 Runory 语音接单概念验证如何通过 Retell Test Audio 关联通话、服务地点、工单和确认邮件，以及真实电话接入需要另行评估的事项。"),
            t("From a test call to a work order", "从模拟通话到维修工单"),
            t("Can a dispatcher trace a confirmed request from the conversation to the right work order? The optional Voice Intake proof of concept lets a team check this with a simulated call in Retell Test Audio.",
              "语音接单是一项可选的概念验证。通过 Retell Test Audio 模拟一次客户报修，看看调度员能否从通话记录找到对应的工单，并核实客户确认过的内容。"),
            section(
                t("What to verify in the pilot", "如何核对试点结果"),
                grid(
                    (t("Confirm the request", "确认报修信息"),
                     paragraph(t("Ask the caller to confirm the contact details, service address and problem. Retell passes the confirmed information to a Runory tool with limited workspace permissions.",
                                 "请来电人确认联系方式、服务地址和故障情况。Retell 将确认后的信息交给 Runory 工具，该工具仅能在工作区授予的权限内操作。"))),
                    (t("Check the work order", "核对工单"),
                     paragraph(t("Verify that Runory matched or created the contact and service site. Check the linked call and activity history, including that a retry of the same request created only one work order.",
                                 "检查 Runory 匹配或新建的联系人和服务地点是否正确。查看关联通话及操作历史，确认同一次请求即使重试也只生成一张工单。"))),
                    (t("Review the confirmation", "核对确认邮件"),
                     paragraph(t("Read the transcript or summary in the conversation timeline. With email configured and a test address supplied, check the work order confirmation and its delivery status separately.",
                                 "在对话时间线上查看通话文字记录或摘要。配置邮件服务并提供测试邮箱后，分别核对工单确认邮件的内容和投递状态。"))),
                ),
            )
            + section(
                t("What the integration requires", "接入需要哪些条件"),
                paragraph(t("The Voice Intake POC Pack builds on the Field Service Management Pack. The v0.5 test uses a configured Retell integration and a dedicated workspace. Runory validates the request and records the result. Treat a confirmed work order and a scheduled appointment as separate outcomes.",
                            "语音接单概念验证包依赖现场服务管理包。v0.5 的验证需要配置 Retell 集成和专用工作区，由 Runory 校验请求并记录结果。工单创建成功后，上门时间仍需单独安排和确认。")),
                paragraph(t("Retell Test Audio needs no Twilio phone number. Run this test in a separate pilot environment with fictional customer details and an email address you control. Keep live providers disconnected from the self-hosted engineering preview.",
                            "Retell Test Audio 无需 Twilio 电话号码。请在独立的试点环境中使用虚构的客户资料和自己控制的测试邮箱。自托管工程预览版请勿连接真实服务商。")),
                actions(doc("docs/product/voice-intake-v0.5-scope-decision.md", "Read the v0.5 test scope", "查看 v0.5 验证范围"), packs),
                anchor="architecture",
            )
            + section(
                t("Before connecting a real number", "接入真实号码之前"),
                paragraph(t("The reference design routes calls through Twilio to Retell AI. Public phone routing, SMS, automatic follow-up and a shared inbox fall outside this test. Evaluate each separately, along with provider fees, consent, recording retention and when to hand a call to a person.",
                            "参考设计通过 Twilio 将电话转接给 Retell AI。公网电话接入、短信、自动跟进和共享收件箱均超出本次验证范围。正式接入前，还需评估服务商费用、来电人授权、录音留存和转人工条件。")),
                actions(repair, pricing),
            ),
        ),
        "packs": (
            t("Business packs for field service and sales | Runory", "现场服务与销售业务包｜Runory"),
            t("Compare the Field Service Management and Sales Quote packs in the self-hosted preview with CRM, support and experimental packs in the source catalog.",
              "了解自托管预览版中的现场服务和销售报价业务包，对照源码目录中的 CRM、客服和实验性业务包，查看各自的清单与用途。"),
            t("Business packs for service teams", "面向服务团队的业务包"),
            t("A pack bundles the modules, records, views and permissions for a business task. Start with the work your team needs to do, then check the release inventory for compatible pack versions.",
              "业务包把一项工作所需的模块、记录类型、视图和权限组合在一起。先从团队要完成的工作出发，再根据发布清单核对适用的业务包版本。"),
            section(
                t("In the self-hosted engineering preview", "自托管工程预览版包含的业务包"),
                grid(
                    pack("fsm", "Field Service Management", "现场服务管理",
                         "Connect a work order to its service site and equipment, then assign a technician and schedule a visit.",
                         "把工单关联到服务地点和设备，再指派技师、安排上门。"),
                    pack("sales-quote", "Sales Quote", "销售报价",
                         "Build a price book for products and services and use it to prepare an itemized quote.",
                         "为产品和服务建立价目表，按明细编制报价单。"),
                ),
                paragraph(t("These manifests match the published preview linked below. For a different release, check the inventory in your download.",
                            "上方清单与下方链接的预览版相符。若使用其他版本，请核对下载包内的清单。")),
                actions(preview, demo),
            )
            + section(
                t("More packs in the source catalog", "源码目录中的其他业务包"),
                paragraph(t("Check module dependencies, permissions and compatibility with your deployment before planning an installation. Availability varies by release.",
                            "各版本包含的业务包有所不同。安装前请先确认所依赖的模块、所需权限和部署环境的兼容性。")),
                grid(
                    pack("crm-lite", "CRM Lite", "轻量 CRM",
                         "Track companies, contacts, deals and follow-up tasks.",
                         "管理公司、联系人、商机和跟进任务。"),
                    pack("after-sales", "After-sales Service", "售后服务",
                         "Track repair requests, returns and warranties.",
                         "跟踪报修申请、退货和保修记录。"),
                    pack("customer-service", "Customer Service", "客户服务",
                         "Manage support tickets, service level policies and a knowledge base.",
                         "管理客服工单、服务等级策略和知识库。"),
                    pack("marketing-capture", "Marketing Capture", "营销获客",
                         "Collect inquiries through landing pages and forms and review submissions.",
                         "通过落地页和表单收集咨询，查看提交记录。"),
                ),
            )
            + section(
                t("Proofs of concept and experiments", "概念验证与探索项目"),
                grid(
                    pack("voice-intake-poc", "Voice Intake POC", "语音接单概念验证",
                         "Test how a Retell conversation creates a work order. Requires the field service pack and a separate provider setup.",
                         "验证 Retell 对话如何生成工单，需要现场服务管理包和单独的服务商配置。"),
                    pack("ai-visibility", "AI Visibility / GEO Seed", "AI 可见性与 GEO 探索",
                         "Explore a data model for entity profiles, citation sources and answer blocks.",
                         "探索如何组织实体档案、引用来源和回答片段。"),
                ),
                actions(voice, (f"{REPO}/tree/main/catalog/packs", t("Full source catalog", "查看完整源码目录"))),
            )
            + section(
                t("How does a template fit in?", "业务包和模板如何配合？"),
                paragraph(t("A pack defines the building blocks. A workspace template can arrange them into navigation and role-specific starting views. The repair work order template on this site is a worked example you can use to decide which fields and checks your team needs.",
                            "业务包提供基础功能，工作区模板可以据此组织导航和不同角色的首页。本站的维修工单模板则是一份具体示例，方便你判断团队需要记录哪些字段、执行哪些检查。")),
                actions(repair, doc("catalog/templates/small-business-field-service/manifest.yaml",
                                    "Field service workspace template", "现场服务工作区模板清单", preview=True)),
            ),
        ),
    }
