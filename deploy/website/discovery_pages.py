"""Bilingual discovery pages for the public site. The site shell supplies the hero."""

from html import escape

from homepage import INSTALL, PREVIEW, PREVIEW_COMMIT, REPO
from repairs import PATHS


# Group the original articles by the decision a visitor is trying to make.
READING = (
    ("Planning a field service pilot", "规划现场服务试点", (
        ("focused-fsm-pilot", "Which workflow should you pilot first?", "如何选定第一个试点流程"),
        ("fsm-pilot-in-1-2-weeks", "A sample one-to-two-week pilot schedule", "一至两周的试点排期示例"),
        ("voice-intake-to-work-order", "From a phone call to a work order", "从接听电话到创建工单"),
        ("crm-sales-fsm-operating-loop", "How customer records, sales and service fit together", "如何衔接客户档案、销售与现场服务"),
    )),
    ("Working with an AI agent", "与 AI 智能体协作", (
        ("agent-native-field-service", "What an agent can do in field service", "智能体如何参与现场服务"),
        ("external-agents-for-sme-software", "Why small teams bring their own agents", "小团队为什么会选用自己的智能体"),
        ("configuration-before-code", "When to configure a workflow before writing code", "哪些流程可以先通过配置实现"),
        ("claude-code-vs-runory", "Building with Claude Code and configuring with Runory", "用 Claude Code 开发与用 Runory 配置的区别"),
    )),
    ("Architecture and oversight", "系统架构与操作治理", (
        ("runory-agent-architecture", "How Runory connects to external agents", "Runory 如何连接外部智能体"),
        ("enterprise-ai-system-of-record", "Where an AI system should keep business records", "AI 应用如何保留权威业务记录"),
        ("governed-agent-runtime", "How a runtime checks an agent’s work", "运行时如何校验智能体的操作"),
        ("agent-token-efficiency", "What affects token use in a business workflow?", "哪些因素影响业务流程的 Token 消耗"),
        ("ai-software-productionization-gap", "What it takes to put AI-generated software into production", "AI 生成的软件上线前还要做什么"),
        ("vibe-coding-to-governed-business-systems", "From a coding prototype to an auditable system", "从编程原型到可审计的业务系统"),
    )),
)


def _section(heading, content):
    return f'<section><h2>{escape(heading)}</h2>{content}</section>'


def _p(text):
    return f'<p>{escape(text)}</p>'


def _actions(*links):
    return '<div class="action-links">' + ''.join(links) + '</div>'


def _grid(*cards):
    return '<div class="card-grid">' + ''.join(
        f'<article><h3>{heading}</h3>{_p(text)}</article>' for heading, text in cards
    ) + '</div>'


def _list(items):
    return '<ul>' + ''.join(f'<li>{item}</li>' for item in items) + '</ul>'


def pages(lang):
    """Return title, description, heading, introduction and body by route slug."""
    def t(en, zh):
        return en if lang == "en" else zh

    def link(slug, en, zh):
        url = slug if slug.startswith("https://") else f"/{lang}/{slug}/"
        return f'<a href="{escape(url)}">{escape(t(en, zh))}</a>'

    demo = link("demo", "Explore demo", "体验演示")
    solution = link(PATHS["solution"], "Repair job management", "上门维修管理")
    template = link(PATHS["template"], "Repair work order template", "维修工单模板")
    guide = link(PATHS["guide"], "AI setup guide", "AI 搭建指南")
    docs = link("docs", "Documentation", "文档")
    packs = link("packs", "Business packs", "业务包")
    agent = link("agent", "Agent interface", "智能体接口")
    security = link("security", "Security", "安全说明")
    voice = link("voice", "Voice intake", "语音接单")
    preview = link(PREVIEW, f"GitHub preview · {PREVIEW_COMMIT[:7]}", f"GitHub 工程预览版 · {PREVIEW_COMMIT[:7]}")
    install = link(INSTALL, "Download the installation guide", "下载安装指南")
    source = f"{REPO}/blob/main/docs/"
    mcp = link(source + "mcp-skill-usage.md", "MCP setup and examples", "MCP 配置与示例")
    operations = link(source + "agent-operations.md", "Agent operations reference", "智能体操作参考")

    product = (
        t("Field service work orders and scheduling | Runory", "现场服务工单与上门排期｜Runory"),
        t("See how a dispatcher, technician and business owner share the details of a repair, from the first call to the final service record.",
          "从首次接听报修电话到审核完工记录，了解调度员、技师和负责人如何在 Runory 中共用一张工单，核对预约和现场凭证。"),
        t("One work order from first call to sign-off", "从接单到验收，共用一张工单"),
        t("A customer calls back to change the visit time. The dispatcher needs the booking, the technician needs the new time and the owner needs to know the job is covered. In Runory, each person can follow the same repair.",
          "客户来电要求改约。调度员要找到原预约，技师要核对新的上门时间，负责人要确认有人接手。三个人可以在 Runory 里围绕同一张工单协作。"),
        _actions(demo, template)
        + _section(t("What each person needs to see", "每个人关心的信息"), _grid(
            (t("Dispatcher", "调度员"),
             t("Match the caller to the right service address. Record the fault and check the assigned technician’s calendar before confirming a new time.",
               "核对来电人和报修地址，记下故障现象。改约时，先查负责技师的日历，再向客户确认时间。")),
            (t("Technician", "现场技师"),
             t("Open the visit on mobile. Check the equipment and access notes, then use the completion form to record the repair, test results and required evidence.",
               "用手机查看上门任务，核对设备和进场说明。维修后，在完工表单里填写处理过程、测试结果，并按要求提交现场凭证。")),
            (t("Owner", "负责人"),
             t("Review the field record alongside the original request. If a part still needs replacing, decide who will quote the work and arrange a return visit.",
               "对照最初的报修内容审核现场记录。如果还要换零件，明确由谁报价、谁安排再次上门。")),
        ))
        + _section(t("Running the first job yourself?", "第一单由你亲自上门？"),
                   _p(t("In the setup guide, a solo owner links their own technician profile for scheduling. For a team, check the dispatcher’s permissions and each technician’s availability. Verify which setup tools your release includes.",
                        "在搭建指南里，独立经营的负责人把自己设为技师，直接给自己排班。团队模式下，需核对调度员权限和各技师的可用时段。请先检查所用版本提供了哪些配置工具。"))
                   + _actions(solution, guide))
        + _section(t("Where an agent helps", "哪些工作可以交给智能体"),
                   _p(t("Ask your connected agent to check which actions are available for an order. After you agree on a time, an authorized agent can request the visit and show you the calendar result. Your team decides what to tell the customer.",
                        "让已连接的智能体检查工单当前允许执行的操作。约定时间后，获授权的智能体可以提交上门安排并展示日历结果。团队核对后，再决定如何回复客户。"))
                   + _actions(agent, link("solutions", "Industry workflows", "行业流程"))),
    )

    solutions = (
        t("Repair and field service solutions by industry | Runory", "上门维修与现场服务行业方案｜Runory"),
        t("Compare a repair callout with HVAC maintenance, home service visits and waterproofing projects. Choose a handoff to test with your team.",
          "比较上门抢修、暖通维保、家庭服务和防水施工的业务流程。从一次接单、派工或勘查报价开始，试用适合团队的工作方式。"),
        t("What happens after a customer asks for help?", "客户报修后，下一步怎么安排？"),
        t("A leaking sink may need one visit. A leaking roof may need a survey, an estimate and a crew. Choose a workflow by the decision your team needs to make next.",
          "修水槽可能只需上门一次。修屋顶漏水，往往得先勘查、报价，再安排施工队。可以从团队接下来要做的决定入手，选择合适的流程。"),
        _section(t("Try a repair callout", "先试一张上门维修单"),
                 _p(t("In this example, Pat reports a leaking kitchen sink and asks for a morning visit. Write down the address and entry instructions, pick an available technician and check that exactly one reservation covers the agreed time.",
                      "在这张模拟工单里，小林报修厨房水槽漏水，希望上午有人上门。记下地址和进门说明，找到有空的技师，再核对约定时段内是否只有一条对应的预约。"))
                 + _actions(solution, template, guide))
        + _section(t("Compare industry workflows", "按行业查看流程"), _grid(
            (link("solutions/home-services", "Home services", "家庭服务"),
             t("For a household with several visits, keep the property details together and record the instructions that apply only to today’s job on the order.",
               "同一住户多次预约时，把房屋的长期信息留在地点档案里，只在今天的工单上写临时要求。")),
            (link("solutions/hvac", "HVAC service and maintenance", "暖通空调维修与保养"),
             t("Identify the unit at the site, check the service history and decide whether the next visit is a repair or routine maintenance.",
               "确认现场是哪一台机组，查阅服务历史，再判断下一次上门是维修还是例行保养。")),
            (link("solutions/waterproofing-repair", "Waterproofing estimates", "防水勘查与报价"),
             t("Follow the handoff from the first report of a leak to an inspection and a proposed scope the customer can review.",
               "从第一次收到渗漏反馈开始，安排现场勘查，再把拟维修范围提交给客户确认。")),
            (link("solutions/waterproofing", "Waterproofing projects and warranty", "防水施工与质保"),
             t("Trace changes in scope through site evidence, sign-off and warranty follow-up when work spans several visits.",
               "对需要多次进场的项目，跟踪施工范围变更、现场凭证、竣工验收与后续质保。")),
        ))
        + _section(t("Choose one handoff to test", "先验证一次交接"),
                   _p(t("For example, measure how often the technician has to call the office for a missing address or access detail. Use sample records to check the fields and roles you need before adding channels such as phone intake.",
                        "例如，记录技师有多少次因为地址或进场说明缺失而打电话回办公室。用模拟记录验证字段和角色权限，再考虑接入电话等渠道。"))
                   + _actions(link("resources/focused-fsm-pilot", "Plan a pilot", "规划试点"), voice, demo)),
    )

    def reading_group(en, zh, entries):
        return _section(t(en, zh), _list(
            link(f"resources/{slug}", title_en, title_zh) for slug, title_en, title_zh in entries
        ))

    resources = (
        t("Field service templates, guides and articles | Runory", "现场服务模板、指南与文章｜Runory"),
        t("Find printable work orders and service reports, an AI setup guide, installation documentation and articles on service pilots, agent workflows and architecture.",
          "查找可打印的维修工单和现场服务报告、AI 搭建指南、安装文档与业务包，按主题阅读现场服务试点、智能体协作和系统架构文章。"),
        t("Templates, guides and field service articles", "现场服务模板、指南与文章"),
        t("Start with the details you need on a repair order. Then follow a sample job through setup and scheduling, or browse the articles by topic.",
          "先看看一张维修工单要记什么，再跟着示例完成配置和排班。也可以按主题查阅文章。"),
        _section(t("Practical tools", "实用工具"), _grid(
            (link(PATHS["hub"], "Field service templates", "现场服务模板"),
             t("Copy or print a blank work order or service report. Compare the examples for dispatch and handoff.",
               "复制或打印空白维修工单和服务报告，对照示例了解接单派工与完工交接的填写方法。")),
            (guide, t("Use a sample request to check the setup, assign a technician and verify one appointment with your agent.",
                      "用一条模拟报修需求，让智能体协助检查配置、指派技师并核实预约。")),
            (docs, t("Find the self-hosted release, installation checks and technical references for connecting your agent.",
                     "查看自托管版本、安装检查步骤和连接智能体所需的技术资料。")),
            (packs, t("See which business records and workflows a pack brings to a workspace.",
                      "了解业务包为工作区提供哪些业务记录和流程。")),
        ))
        + ''.join(reading_group(*group) for group in READING),
    )

    platform = (
        t("Business packs, workspace extensions and permissions | Runory", "业务包、工作区扩展与权限｜Runory"),
        t("Learn how Runory uses business packs, workspace extensions and shared permission checks to adapt a field service process for your team.",
          "了解 Runory 如何通过业务包、工作区扩展和统一权限检查，支持团队定制现场服务流程。以添加进场说明为例，查看变更如何预览和核实。"),
        t("How a workspace fits your service process", "如何按业务流程配置工作区"),
        t("A standard work order covers common repairs. Your team might also need a place for one-off instructions, such as which entrance to use. Here’s how a change like that fits into Runory.",
          "标准工单可以记录常见维修需求。团队有时还需要记录临时进场要求，例如这次上门走哪扇门。以这个小改动为例，看看 Runory 的配置方式。"),
        _section(t("What goes into a workspace", "工作区由什么组成"), _grid(
            (t("Business packs", "业务包"),
             t("The Field Service pack brings related records together, including service sites, technicians, work orders and visits. The installed pack determines which objects the team can use.",
               "现场服务业务包提供服务地点、技师、工单和上门任务等关联记录。团队能使用哪些业务对象，取决于已安装的包。")),
            (t("Starter templates", "开通模板"),
             t("A starter describes what to install or reuse for a business. Review the proposed setup and missing prerequisites before approving it for a workspace.",
               "开通模板列出某类业务需要安装或复用的内容。先查看配置方案和缺少的必要条件，再批准应用到工作区。")),
            (t("Workspace extensions", "工作区扩展"),
             t("Extensions let a team add a field or adjust a view at supported points. The change belongs to that workspace and leaves the original module intact.",
               "团队可以在模块允许的位置增加字段或调整视图。改动保存在当前工作区，原模块保持不变。")),
        ) + _actions(packs, guide))
        + _section(t("A change you can review", "一次可以核对的变更"),
                   _p(t("Check whether the work order already has a place for access notes. For a new field, preview its name and position on the form. After approval, open a test job, save a note and confirm it appears when the technician reopens the job.",
                        "先检查工单是否已有进场说明。如果要新增字段，预览它的名称和表单位置。获批后，用测试工单保存一条说明，再从技师视角重新打开，核对能否看到。"))
                   + _actions(template, operations))
        + _section(t("Who can change a record?", "谁可以更改记录？"),
                   _p(t("Runory checks the caller’s permissions and business rules when a person or an agent makes a request. For example, a technician may be able to read an assigned visit while only a dispatcher can reassign it. Check the actual roles and audit history in your workspace.",
                        "无论是人还是智能体发起请求，Runory 都会检查调用者权限和业务规则。例如，可以授权技师查看自己的任务，把改派权限留给调度员。请在工作区核对实际角色和审计记录。"))
                   + _actions(agent, security, docs)),
    )

    agent_page = (
        t("Connect your AI agent to field service tools with MCP | Runory", "通过 MCP 连接现场服务工具与 AI 智能体｜Runory"),
        t("Connect an external AI agent to Runory, check its workspace permissions and verify a sample repair appointment against the technician’s calendar.",
          "通过 MCP 将外部 AI 智能体接入 Runory。检查工作区权限、预览操作，再用模拟维修单核对技师日历里的预约。"),
        t("Give your agent a repair to plan", "让智能体试着安排一次上门维修"),
        t("Your agent runs in your own client. It uses the Model Context Protocol (MCP) to ask Runory what it can do, request an authorized action and read back the result.",
          "智能体在你自己的客户端中运行。它通过模型上下文协议（MCP）查询 Runory 允许的操作，在授权范围内提交请求，并读取执行结果。"),
        _section(t("Start with a request you can check", "先给一条能核实结果的指令"),
                 _p(t("“Use the test workspace. Find the kitchen sink repair and check whether I can take the job myself tomorrow morning. Show me the work order, technician and proposed time. Wait for my approval before booking.”",
                      "“请在测试工作区查找厨房水槽漏水的工单，看看明天上午能不能由我亲自上门。先把工单、技师和建议时段列给我，等我确认再预约。”"))
                 + _actions(template, guide))
        + _section(t("From request to reservation", "从提出需求到核实预约"), _grid(
            (t("Check access", "核对权限"),
             t("Connect a compatible client to Runory’s MCP server over stdio. Inspect the installed tools, workspace and available commands for the order. Keep credentials out of the prompt.",
               "用兼容的客户端通过 stdio 连接 Runory MCP 服务。核实已安装的工具、工作区和这张工单可用的指令。不要把密钥写进提示词。")),
            (t("Review the proposed visit", "确认上门方案"),
             t("Check the technician, time zone and both ends of the visit window. Where supported, an authorized agent can triage the order and request the visit once you approve.",
               "核对技师、时区、开始和结束时间。版本支持且权限满足时，智能体可以在你确认后对工单进行分类并提交上门安排。")),
            (t("Verify the calendar", "核实日历"),
             t("Look for a single confirmed reservation for the right person and time. If the slot is tentative or the result is missing, check the calendar before making a promise or retrying.",
               "确认对应技师和时段只有一条已确认的预约。如果时段暂定或结果缺失，先检查日历，以免误报或重复安排。")),
        ))
        + _section(t("Check your release first", "先检查所用版本"),
                   _p(t("Use the installation guide that came with your download. The main branch can include additional tools. If an action or permission is missing, ask the agent to stop and explain what it found.",
                        "请使用随下载版本附带的安装指南。主分支可能包含更多工具。缺少操作或权限时，让智能体停下并说明原因。"))
                   + _actions(mcp, operations, docs)),
    )

    documentation = (
        t("Runory documentation | Self-hosting, workspace and MCP", "Runory 文档｜自托管、工作区与 MCP"),
        t("Install the self-hosted engineering preview, verify the download and find guides to workspace configuration, repair workflows and MCP tools.",
          "下载并校验 Runory 自托管工程预览版，查看安装步骤、工作区配置、维修业务流程和 MCP 智能体工具参考文档。"),
        t("Runory documentation", "Runory 文档"),
        t("Explore a sample job in your browser or set up a private test instance. For a local installation, use the instructions published with the exact release you download.",
          "你可以先在浏览器里体验模拟工单，也可以在自己的环境搭建测试实例。本地安装时，请使用与下载版本配套的说明。"),
        _actions(demo, guide)
        + _section(t("Install the self-hosted engineering preview", "安装自托管工程预览版"),
                   _p(t("The preview bundles Field Service and Sales Quote on one Linux amd64 host using Docker Compose, SQLite and local attachment storage. Keep the instance private, use synthetic data and leave live service providers disconnected.",
                        "工程预览版包含现场服务和销售报价业务包。在单台 Linux amd64 主机上用 Docker Compose 运行，数据存入 SQLite，附件保存在本地。请仅在私有环境使用模拟数据，不接入真实服务商。"))
                   + _list([
                       t("Download the archive and SHA256SUMS from the same release. Verify the archive before extracting it and the included files before installation.",
                         "从同一发布版本下载压缩包和 SHA256SUMS。解压前校验压缩包，安装前校验包内文件。"),
                       t("Use a new volume. Follow the bundled AGENT-INSTALL.md to initialize the instance and verify owner sign-in.",
                         "使用全新的数据卷，按照包内的 AGENT-INSTALL.md 初始化实例，确认负责人可以登录。"),
                       t("Check the release scope before trying source examples. This preview is for evaluation with test records only.",
                         "试用源码示例前，核对发布版本支持的范围。此预览版仅供使用测试记录进行评估。"),
                   ])
                   + _actions(preview, install, link(f"{REPO}/releases", "All releases", "全部版本")))
        + _section(t("Source documentation", "源码参考文档"),
                   _p(t("These links follow the main branch on GitHub. Check the version and available tools in your installation before applying a change.",
                        "以下链接指向 GitHub 主分支文档。应用变更前，先核对安装版本和实际可用的工具。"))
                   + _grid(
                       (link(source + "workspace-guide.md", "Workspace guide", "工作区使用指南"),
                        t("Find records, check role access and review changes in a workspace.", "查找记录、检查角色权限、查看工作区变更。")),
                       (mcp, t("Connect an external client and inspect the operations it can request.", "接入外部客户端，核对它可以请求的操作。")),
                       (operations, t("Review the rules for planning, previewing and applying a workspace extension.", "查看如何规划、预览和应用工作区扩展。")),
                   )
                   + _actions(link(source + "README.md", "Documentation index", "文档目录"), security)),
    )

    return {
        "product": product,
        "platform": platform,
        "solutions": solutions,
        "resources": resources,
        "agent": agent_page,
        "docs": documentation,
    }
