"""The production site's service, operating-model and resource content, in two languages."""
from html import escape

EXPLORE = {
    "zh": {
        "title": "深入了解 Runory",
        "destinations": (
            ("docs", "安装文档"),
            ("solutions", "行业解决方案"),
            ("resources", "全部资源"),
        ),
        "topics": (
            (
                "一张维修工单", "从客户描述的故障开始，把地点、上门时间和维修记录放在一起。",
                (
                    ("接单", "核对联系人和服务地点，记下故障现象、现场设备和临时进场要求。"),
                    ("预约", "查看负责技师的日历。只有时段、人员和预约结果都核对无误，才能向客户确认时间。"),
                ),
                (("product", "查看工单流程"),),
            ),
            (
                "办公室与现场", "调度员在电脑上安排上门，技师在手机上查看任务并提交完工记录。",
                (
                    ("现场技师", "到场后核对设备，记录维修内容和测试结果，按表单要求提交现场凭证。"),
                    ("负责人", "对照客户最初的要求审核完工记录，决定是否需要补充报价或再次上门。"),
                ),
                (("demo", "体验 Demo"),),
            ),
            (
                "智能体的权限", "通过 MCP 连接自己的智能体，先查看它在工作区可以执行哪些操作。",
                (
                    ("操作前", "核实目标工作区、角色和可用工具。让智能体先提出安排，等你确认再预约。"),
                    ("操作后", "检查工单上的上门任务与技师日历。若预约仍是暂定状态，请先核实再答复客户。"),
                ),
                (("agent", "了解智能体接口"),),
            ),
            (
                "按需配置", "先查看业务包提供的记录和表单，再决定团队是否需要额外字段。",
                (
                    ("业务包", "现场服务业务包提供工单、技师和上门任务等关联记录。请核对所用版本的功能清单。"),
                    ("工作区扩展", "例如，给工单增加一栏临时进场说明。先预览新字段在表单上的位置，批准后再应用。"),
                ),
                (("platform", "了解工作区配置"),),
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
            ("docs", "Installation docs"),
            ("solutions", "Industry solutions"),
            ("resources", "All resources"),
        ),
        "topics": (
            (
                "The work order", "Keep the customer’s request, service address, visit and repair notes together.",
                (
                    ("Intake", "Match the caller to the service site. Record the fault, the equipment involved and any special instructions for this visit."),
                    ("Booking", "Check the technician’s calendar. Match the person, time and confirmed reservation before promising a slot to the customer."),
                ),
                (("product", "See how a work order moves"),),
            ),
            (
                "Office and field", "Dispatchers plan visits on desktop. Technicians open assignments and submit repair notes on mobile.",
                (
                    ("Technician", "Check the equipment on site. Record the work, test results and evidence requested on the completion form."),
                    ("Owner", "Compare the service record with the original request. Decide whether the customer needs a new quote or a return visit."),
                ),
                (("demo", "Explore live demo"),),
            ),
            (
                "Agent permissions", "Connect your own agent through MCP and check what it can do in the workspace.",
                (
                    ("Before booking", "Check the workspace, roles and available tools. Ask the agent to propose a visit and wait for approval."),
                    ("After booking", "Compare the visit with the technician’s calendar. If the slot is tentative, verify the reservation before replying to the customer."),
                ),
                (("agent", "Explore the agent interface"),),
            ),
            (
                "Customization", "Check the records and forms in a business pack before adding fields for your team.",
                (
                    ("Business packs", "The Field Service pack connects work orders, technicians and visits. Check the inventory for your release."),
                    ("Workspace extensions", "For example, add a field for temporary access notes on a repair order. Preview its position on the form before approving the change."),
                ),
                (("platform", "See how a workspace is configured"),),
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
        ("templates/field-service-report", "Service report template" if lang == "en" else "现场服务报告模板"),
        ("guides/assemble-repair-software-with-ai", "AI setup guide" if lang == "en" else "AI 搭建指南"),
    )
    repair_links = "".join(render_link(lang, path, label) for path, label in repairs)
    repair_label = "Try a sample repair" if lang == "en" else "从一张维修工单开始"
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
