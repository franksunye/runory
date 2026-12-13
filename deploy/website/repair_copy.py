"""Public repair workflow and template copy. Each brief can be used on its own."""

_EN_START = (
    "Use synthetic data in an authorized Runory test workspace. Check the release, stdio MCP tools and permissions. "
    "Preview the Small Business Field Service template and FSM Pack. Show what changes and what stays. Wait for my approval. "
    "Stop if a permission or tool is missing."
)
_EN_CHECK = (
    "Check the technician and time. Report one booking only if the linked reservation is confirmed "
    "and conflict-free. Flag tentative or unclear results. Leave field work and sign-off to people."
)
_ZH_START = (
    "只在已授权的 Runory 测试工作区使用模拟数据。检查版本、stdio MCP 工具和权限，预览 Small Business Field Service 模板和 FSM Pack。"
    "列出将新增和复用的内容，等我批准后再操作。缺少工具或权限时请停下并说明原因。"
)
_ZH_CHECK = (
    "核对工单只关联一次上门，技师和时段都正确，且排期已确认、无冲突，才报告预约成功。"
    "暂定或无法核实的时段交给人工处理。现场作业和签字确认由人完成。"
)

COPY = {
    "en": {
        "solution": {
            "title": "Repair Job Management for Small Field Service Teams | Runory",
            "description": "Follow a plumbing repair from the first call to a confirmed appointment. See what the dispatcher, field technician and supervisor each need to know.",
            "label": "Repair job management",
            "heading": "From a leaking sink to a booked visit",
            "intro": "“The sink in Unit 4 is leaking. Can someone come tomorrow morning?” In this sample job, Pat is the contact, the building is the service site and the leak needs its own work order.",
            "steps": [
                ("Capture the request", "Find the customer and check Pat’s contact details. Confirm the unit, access instructions and urgency before creating the work order."),
                ("Agree on a time", "Check the technician’s skills, service area and calendar. Agree on a date and time zone with Pat, then verify that the visit has a confirmed reservation."),
                ("Review the repair", "The assigned technician records what they found and submits the completion form. A supervisor reviews the evidence and either closes the job or requests changes."),
            ],
            "sections": [
                ("Who schedules the visit?", "An owner who does the repair can link their own account as the technician. In a larger team, the dispatcher uses the desktop schedule to assign a field technician. Both paths keep the appointment on the original work order."),
                ("What does the technician see?", "On the mobile web app, the assigned technician can check the visit, site and instructions before heading out. If the leak needs a different repair, the technician makes that judgment on site and records the findings for review."),
            ],
        },
        "template": {
            "title": "Repair Work Order Template and AI Setup Briefs | Runory",
            "description": "Explore customer, service site, job and appointment fields in Runory’s repair work order template. Copy an AI brief for an owner or a dispatcher.",
            "label": "Repair work order template",
            "heading": "What belongs on a repair work order?",
            "intro": "Start with the official Small Business Field Service template. Keep the customer’s usual details on file and record what changes for each repair on the work order and visit.",
            "steps": [
                ("Customer and site", "Store the customer name and phone, link the contact and add the service address. Use the site’s access notes for standing instructions."),
                ("Work order", "Give the job a title, description and priority. Link the customer, contact and service site so the next repair at the same address can have its own history."),
                ("Service visit", "Link each visit to the work order and technician. Record the start, end and visit notes, then check the calendar reservation separately."),
            ],
            "sections": [
                ("Add a note for this job", "“Use the side entrance today” applies to one repair. Preview an optional Access notes field on the work order form as a Workspace Extension. Review the proposed form change before approval. After applying it, check the field on desktop and mobile."),
                ("Keep scheduling accountable", "The official template and Pack in the source catalog are small-business-field-service@1.0.0 and fsm-pack@1.2.0. Check your release before using either brief. Use the authorized triage and dispatch actions. Editing a status field cannot reserve a time."),
            ],
            "briefs": [
                ("I handle my own repairs", f"{_EN_START}\n\n"
                 "I do the repairs. Check for my technician profile and link my account if needed. Don’t invite anyone. "
                 "Open one sink leak work order for Sample Building, contact Pat, Unit 4 at 2 Test Street. Put routine access notes on the site. "
                 "Confirm March 19, 2030, 10:00–11:00 UTC with me before triage and dispatch.\n\n"
                 f"{_EN_CHECK}"),
                ("A dispatcher schedules the team", f"{_EN_START}\n\n"
                 "Verify the existing dispatcher and technician. Preview optional Access notes after the basic fields on work_order_form. "
                 "Show the placement and get my approval before applying it. "
                 "Open one sink leak work order for Sample Building, contact Pat, Unit 4 at 2 Test Street. Add “Use side entrance today.” "
                 "The dispatcher must sign in, confirm March 19, 2030, 10:00–11:00 UTC and assign the technician. "
                 "Verify the technician sees the visit and note on mobile.\n\n"
                 f"{_EN_CHECK}"),
            ],
        },
    },
    "zh": {
        "solution": {
            "title": "小型维修团队的工单管理与上门预约 | Runory",
            "description": "以厨房水槽漏水为例，了解维修团队如何登记报修、确认上门时间、派工和审核完工记录，以及调度员、现场技师和主管各自负责的步骤。",
            "label": "维修工单管理",
            "heading": "客户报修水槽漏水，谁能明早上门？",
            "intro": "假设小林来电说，4 号房的厨房水槽漏水，希望明早有人上门。先核对联系人和服务地址，再为这次漏水单独建一张工单。",
            "steps": [
                ("说清维修需求", "找到客户档案，核对小林的联系方式。确认房号、进门方式和紧急程度，把漏水情况记入工单。"),
                ("约定上门时间", "查看技师的技能、服务区域和日历空档。和小林敲定日期、时段及时区，再核实这次上门已占用对应的日历时段。"),
                ("审核完工记录", "接单技师记录现场情况并提交完工表单。主管根据现场凭证审核，决定关闭工单还是退回补充。"),
            ],
            "sections": [
                ("一个人经营，也能给自己派工", "老板亲自上门时，可以把自己的账号关联到技师档案。团队分工时，调度员在电脑上查看排期并指派技师。两种方式都能从原工单查到这次预约。"),
                ("技师出发前能看到什么？", "技师打开手机网页，就能查看派给自己的上门任务、服务地点和注意事项。如果到场后发现实际问题与报修描述有出入，由技师现场判断，记录处理情况并提交审核。"),
            ],
        },
        "template": {
            "title": "维修工单模板、字段说明与 AI 配置示例 | Runory",
            "description": "查看维修工单中的客户、联系人、服务地点、技师和预约字段。根据老板亲自上门或调度员派工两种分工，复制对应的 AI 配置指令。",
            "label": "维修工单模板",
            "heading": "一张维修工单要记哪些信息？",
            "intro": "从官方 Small Business Field Service 模板开始。客户和地点的常用信息可以复用，每次报修的具体问题和上门安排分别记在工单和上门记录里。",
            "steps": [
                ("客户与服务地点", "保存客户名称和电话，关联联系人，登记服务地址。长期适用的进门说明放在服务地点的备注里。"),
                ("维修工单", "填写标题、问题描述和优先级，关联客户、联系人和服务地点。同一地址下次再报修时可以单独建单，保留历次维修记录。"),
                ("上门记录", "每次上门都关联工单和技师，记录开始时间、结束时间和备注。还要单独核对日历里的排期是否已确认。"),
            ],
            "sections": [
                ("只对这次维修有效的提醒放在哪里？", "例如“今天请走侧门”，可以通过工作区扩展，在工单表单上增加选填的“进门说明”。审批前预览工单表单的变更，应用后再核对电脑和手机上的显示位置。"),
                ("派工要经过哪些操作？", "源码目录中的官方模板为 small-business-field-service@1.0.0，业务包为 fsm-pack@1.2.0。使用下方指令前先核对安装版本。由有权限的人或 Agent 按流程受理并派工，单独改工单状态无法预留时段。"),
            ],
            "briefs": [
                ("我自己接单并上门", f"{_ZH_START}\n\n"
                 "我是老板，也亲自上门。先查找并复用我的技师档案，必要时关联我的账号，无需邀请员工。"
                 "为示例大厦创建一张厨房水槽漏水工单，联系人小林，地址为测试路 2 号 4 号房。常用进门说明放在服务地点。"
                 "先和我确认 2030 年 3 月 19 日 10:00–11:00（UTC），再受理并派给我。\n\n"
                 f"{_ZH_CHECK}"),
                ("由调度员安排技师上门", f"{_ZH_START}\n\n"
                 "核对已有调度员和现场技师。请在工单基本信息之后预览选填的“进门说明”字段，向我展示它在 work_order_form 上的位置，等我批准再应用。"
                 "为示例大厦创建一张厨房水槽漏水工单，联系人小林，地址为测试路 2 号 4 号房。工单注明“今天请走侧门”。"
                 "由调度员用自己的账号确认 2030 年 3 月 19 日 10:00–11:00（UTC），受理并派给该技师。核对技师能在手机上看到本次上门和备注。\n\n"
                 f"{_ZH_CHECK}"),
            ],
        },
    },
}
