"""The production site's service, operating-model and resource content, in two languages."""
from html import escape

EXPLORE = {
    "zh": {
        "title": "深入了解 Runory",
        "destinations": (
            ("agent", "Agent 接口"),
            ("solutions", "行业解决方案"),
            ("resources", "全部资源"),
        ),
        "topics": (
            (
                "服务覆盖", "从语音与短信接单，到 CRM、销售、现场服务、收款与客户留存。",
                (
                    ("接单与客户档案", "电话、短信、网页与人工录入的需求，关联同一位客户和服务地点。"),
                    ("报价与工单", "销售团队编制维修方案和费用明细，经负责人审批、客户确认后，将同一项工作交给现场团队。"),
                    ("完工与后续服务", "现场团队回传服务记录，管理者据此跟进收款、回访与后续服务。"),
                ),
                (),
            ),
            (
                "语音接单", "在参考架构中，Twilio 接入电话，Retell AI 处理对话，Runory 执行业务操作。",
                (
                    ("Twilio", "提供电话号码、公共电话网接入和 SIP 路由。"),
                    ("Retell AI", "进行实时语音对话，按需要调用工具。"),
                    ("Runory", "匹配客户和服务地点，把通话中的需求关联到工单、预约和跟进记录。"),
                ),
                (("voice/#architecture", "查看语音架构"),),
            ),
            (
                "业务如何交给 Agent", "负责人设定目标和规则，外部 Agent 发起操作，Runory 校验权限、执行并记录结果。",
                (
                    ("配置", "在授权范围内调整字段、表单、角色、流程与报表。"),
                    ("运营", "按业务指令创建记录、分派工作、更新线索、报价或工单状态。"),
                    ("调度", "按时间或条件安排检查、提醒和后续动作。"),
                    ("治理", "Runory Runtime 根据身份、权限和业务规则校验指令。需要确认的变更交由负责人审核。执行结果可追溯。"),
                ),
                (),
            ),
            (
                "团队角色与业务成果", "客服、销售、调度、现场团队、管理者及 Agent 共用业务记录，减少交接和重复录入。",
                (
                    ("接单与销售", "客服识别客户、需求和紧急程度，销售与顾问跟进勘查、报价和签约。"),
                    ("调度与现场", "调度协调人员、区域与时段，技术员通过手机提交表单、现场凭证和完工记录。"),
                    ("管理者与 Agent", "管理者查看异常、转化与履约结果，外部 Agent 在获准范围内协助运营并跟进任务。"),
                    ("业务成果", "从电话、消息和网页承接更多需求，加快从接单到履约的交接，并保留关键操作的审批和审计记录。"),
                ),
                (),
            ),
        ),
        "readings_label": "平台与工程",
        "readings": (
            ("resources/agent-token-efficiency", "Agent 执行效率"),
            ("resources/governed-agent-runtime", "可信运行时"),
            ("resources/vibe-coding-to-governed-business-systems", "从 Vibe Coding 到可信业务系统"),
        ),
    },
    "en": {
        "title": "Explore Runory",
        "destinations": (
            ("agent", "Agent interface"),
            ("solutions", "Industry solutions"),
            ("resources", "All resources"),
        ),
        "topics": (
            (
                "Service operations", "Voice and SMS intake, CRM, sales, field service, payments and customer retention.",
                (
                    ("Intake and CRM", "Connect requests from calls, text, web or manual entry to the same customer and service site."),
                    ("Quotes and work orders", "Sales prepares the scope and line items. The manager approves, the customer accepts, and the field team receives the same job."),
                    ("Closeout and follow-up", "The field team submits its service record. Managers can use it to follow up on payments and future work."),
                ),
                (),
            ),
            (
                "Voice intake", "The reference architecture uses Twilio for calls, Retell AI for dialogue and Runory for business operations.",
                (
                    ("Twilio", "Phone numbers, public telephone network access and SIP routing."),
                    ("Retell AI", "Real-time conversation and tool calls during the conversation."),
                    ("Runory", "Match customers and service sites, then connect the request to work orders, appointments and follow-up."),
                ),
                (("voice/#architecture", "See the voice architecture"),),
            ),
            (
                "How agents operate", "The owner sets goals and rules. An external agent initiates a task. Runory checks permission, executes and records the result.",
                (
                    ("Configure", "Adapt fields, forms, roles, workflows and reports within the workspace’s permissions."),
                    ("Operate", "Create records, assign work and update leads, quotes and work orders through business commands."),
                    ("Schedule", "Set recurring checks, reminders and actions triggered by business conditions."),
                    ("Control", "Runory Runtime checks identity, permissions and business rules, routes changes for approval when needed and records the outcome."),
                ),
                (),
            ),
            (
                "Teams and outcomes", "Service, sales, dispatch, field teams, managers and agents share the same record across handoffs.",
                (
                    ("Service and sales", "Service staff identify the customer, request and urgency. Sales follows up on inspections, estimates and contracts."),
                    ("Dispatch and field teams", "Dispatch coordinates people, territories and availability. Technicians capture forms, evidence and closeout records on mobile."),
                    ("Managers and agents", "Managers review exceptions, conversion and delivery. External agents operate and follow up within scoped permissions."),
                    ("Business outcomes", "Capture more demand across channels, shorten handoffs and reduce repeat entry while retaining approval and audit records for important changes."),
                ),
                (),
            ),
        ),
        "readings_label": "Platform and engineering",
        "readings": (
            ("resources/agent-token-efficiency", "Agent execution efficiency"),
            ("resources/governed-agent-runtime", "The governed runtime"),
            ("resources/vibe-coding-to-governed-business-systems", "From vibe coding to governed business systems"),
        ),
    },
}


def render_link(lang, path, name):
    route, marker, fragment = path.partition("#")
    url = f"/{lang}/{route.rstrip('/')}/{marker}{fragment}"
    return f'<a href="{escape(url)}">{escape(name)}</a>'


def render_topic(lang, item):
    title, summary, definitions, destinations = item
    terms = "".join(
        f"<div><dt>{escape(term)}</dt><dd>{escape(description)}</dd></div>"
        for term, description in definitions
    )
    links = "".join(render_link(lang, path, label) for path, label in destinations)
    links = f'<div class="explore-detail-links">{links}</div>' if links else ""
    return (
        '<details class="explore-topic"><summary>'
        f'<strong>{escape(title)}</strong><span>{escape(summary)}</span>'
        '<i class="explore-toggle" aria-hidden="true"></i></summary>'
        f'<div class="explore-body"><dl>{terms}</dl>{links}</div></details>'
    )


def render_explore(lang):
    section = EXPLORE[lang]
    nav = "".join(render_link(lang, path, name) for path, name in section["destinations"])
    repairs = (
        ("solutions/repair-job-management", "Repair job management" if lang == "en" else "维修工单管理"),
        ("templates/repair-work-order", "Work order template" if lang == "en" else "维修工单模板"),
        ("guides/assemble-repair-software-with-ai", "AI setup guide" if lang == "en" else "AI 配置指南"),
    )
    repair_links = "".join(render_link(lang, path, label) for path, label in repairs)
    repair_label = "Try a sample repair" if lang == "en" else "用一笔报修试试 Runory"
    topics = "".join(render_topic(lang, topic) for topic in section["topics"])
    reading_links = "".join(render_link(lang, path, name) for path, name in section["readings"])
    return (
        '<section class="explore-band" aria-labelledby="explore-title"><div class="wrap explore-inner">'
        f'<div class="explore-lead"><h2 id="explore-title">{escape(section["title"])}</h2>'
        f'<nav class="explore-nav" aria-labelledby="explore-title">{nav}</nav></div>'
        '<div class="explore-sections"><div class="explore-repair">'
        f'<h3 id="repair-entry">{repair_label}</h3><nav aria-labelledby="repair-entry">{repair_links}</nav></div>'
        f'{topics}</div>'
        '<div class="explore-reading"><h3 id="explore-reading-title">'
        f'{escape(section["readings_label"])}</h3><nav aria-labelledby="explore-reading-title">{reading_links}</nav></div>'
        '</div></section>'
    )
