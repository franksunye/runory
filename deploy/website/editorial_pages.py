"""Bilingual articles and industry examples at the original public URLs.

Each entry has a short title (also used for related links), a search description,
a headline, an introduction, sections, and the slugs of related pages. Keep both
languages next to each other so that product boundaries stay consistent.
"""

from html import escape
from pathlib import Path

from repairs import PATHS


def pages(lang: str, site: Path):
    def t(en, zh):
        return zh if lang == "zh" else en

    entries = {**_industries(t), **_pilots(t), **_agents(t), **_engineering(t)}
    labels = {
        "resources": t("All resources", "全部资源"),
        "solutions": t("All solutions", "全部行业方案"),
        "demo": t("Explore the demo", "体验演示"),
        "voice": t("Voice preview", "语音接单验证范围"),
        "agent": t("Agent interface", "智能体接口"),
        "security": t("Security and controls", "安全与权限"),
        "docs": t("Documentation", "技术文档"),
        PATHS["template"]: t("Repair work order template", "维修工单模板"),
        PATHS["report"]: t("Field service report template", "现场服务报告模板"),
        PATHS["guide"]: t("AI setup guide", "AI 搭建指南"),
        PATHS["solution"]: t("Repair job management", "上门维修管理"),
        **{slug: entry[0] for slug, entry in entries.items()},
    }

    def section(title, *paragraphs):
        content = "".join(f"<p>{escape(p)}</p>" for p in paragraphs)
        return f"<section><h2>{escape(title)}</h2>{content}</section>"

    result = {}
    for slug, (title, description, heading, intro, sections, related) in entries.items():
        # Replacing a page in the archive must not silently introduce a new URL.
        if not (site / lang / slug / "index.html").is_file():
            raise ValueError(f"Missing original article for /{lang}/{slug}/")
        hub = slug.split("/")[0]
        links = "".join(
            f'<a href="/{lang}/{route}/">{escape(labels[route])}</a>' for route in (*related, hub)
        )
        body = "".join(section(*item) for item in sections)
        body += f'<div class="action-links">{links}</div>'
        result[slug] = (title + t(" | Runory", "｜Runory"), description, heading, intro, body)
    return result


def _industries(t):
    return {
        "solutions/home-services": (
            t("Home service scheduling", "家庭服务排期"),
            t("Plan a home service visit with the right contact, property details and access notes. Carry repair history forward without reusing old instructions.",
              "安排家庭维修上门时，如何区分报修人、现场联系人和服务地址，核对本次进场要求，并保留后续回访需要的维修历史。"),
            t("What the technician needs before a home visit", "家庭维修上门前，技师需要哪些信息？"),
            t("A landlord calls about a leaking sink. A tenant will open the door, and the landlord wants to approve any extra work. The dispatcher needs to know who can make each decision.",
              "房东来电报修厨房水槽漏水，租客负责开门，额外费用要由房东确认。调度员要弄清楚这次上门每件事该找谁。"),
            (
                (t("Separate the household from the visit", "分清长期信息和本次要求"),
                 t("Match the address down to the apartment number. Keep the location and previous repairs with the property. Put the tenant’s availability for this visit on the work order so next month’s technician will check again.",
                   "先核对到楼栋和门牌号。地点档案可以保留房屋位置和历次维修情况。租客今天方便开门的时间写在本次工单上，下个月再来时应重新确认。")),
                (t("Book a time both sides can use", "确认双方都有空的时段"),
                 t("Check who can handle the reported problem, how much time the visit needs and which appointments are already on that technician’s calendar. Confirm the window with the person meeting the technician. Record who should receive an estimate if the scope changes.",
                   "根据报修内容确认技师是否合适、预计需要多久，再核对技师日历上已有的预约。与现场接待人确认上门时间，并写清维修范围发生变化时由谁接收报价。")),
                (t("Leave a useful record for the next call", "让下一位接线员接得上"),
                 t("Ask the technician to document the actual fault, the work performed and the test result. If a return trip is needed, assign someone to follow up and say what is still open. A dispatcher answering a callback should be able to explain the next step.",
                   "请技师记录现场确认的故障、已完成的工作和测试结果。需要再次上门时，写明尚未处理的事项和跟进人。客户再来电，接线员就能说明下一步安排。")),
            ),
            (PATHS["template"], "demo"),
        ),
        "solutions/hvac": (
            t("HVAC service and maintenance", "暖通空调维修与保养"),
            t("Follow a rooftop repair from the HVAC work order to the field service report. Identify the unit, schedule the visit and record the test results.",
              "以屋顶空调不制冷为例，了解暖通维修工单上该写哪些设备信息、如何安排上门，以及技师如何在现场服务报告中记录维修和复测结果。"),
            t("What goes on an HVAC work order?", "暖通空调维修工单怎么填？"),
            t("“The rooftop unit isn’t cooling.” Northline Service Depot has two rooftop units, and last month’s maintenance record covers only one. How does the dispatcher know which one needs attention?",
              "“屋顶那台空调不制冷了。”Northline 服务站的屋顶有两台机组，上个月只保养过其中一台。调度员怎么确认这次报修的是哪一台？"),
            (
                (t("Identify the unit on the work order", "在工单上写清报修机组"),
                 t("Record the service address, rooftop location and customer’s description. Check the unit number against the service history. If the number is missing, ask the technician to verify it on arrival.",
                   "在工单上填写服务地址、屋顶安装位置和客户描述的故障现象，再用机组编号核对维保记录。客户说不清编号时，注明由技师到场核实。")),
                (t("Choose a repair or a maintenance visit", "区分故障维修与例行保养"),
                 t("An open maintenance appointment may cover a different unit or task. Check the agreed scope, roof access, required skills and technician’s calendar before confirming a visit. If the customer wants an estimate first, write “assessment only” on the work order.",
                   "已有的保养预约可能对应另一台机组或其他项目。确认上门时间前，核对服务范围、屋顶进场条件、所需技能和技师空档。若客户要求先报价，在工单上注明本次只做勘查。")),
                (t("Link the service report to the visit", "把现场服务报告关联到这次上门"),
                 t("Use the work order number and visit reference on the report. In the Northline example, David Park replaced the air filter and cleaned the condenser coils. He noted the result in his field service report. Cooling was back in range with no active faults.",
                   "在报告上填写工单编号和本次上门任务编号。以 Northline 服务站为例，技师 David Park 更换了空气滤芯，清洗了冷凝器盘管。他在报告中写道：“复测时制冷已恢复正常，未发现当前故障。”")),
            ),
            (PATHS["template"], PATHS["report"], PATHS["guide"]),
        ),
        "solutions/waterproofing-repair": (
            t("Waterproofing inspection and estimate", "防水勘查与报价"),
            t("Turn a leak report into a site inspection and repair estimate. Distinguish reported symptoms, site evidence, exclusions and customer decisions.",
              "把一条渗漏反馈转成现场勘查任务和可供客户确认的维修报价，分别记录客户描述、现场证据、报价范围与待确认事项。"),
            t("From a reported leak to a waterproofing estimate", "从渗漏报修到防水维修报价"),
            t("A resident spots a stain on the ceiling after heavy rain. The stain tells the inspector where to look. The cause and repair area still need a site assessment.",
              "大雨过后，住户发现天花板出现水印。水印位置是勘查线索，渗漏原因和维修范围还要等专业人员到场确认。"),
            (
                (t("Prepare the inspection order", "准备勘查工单"),
                 t("Record when the stain appeared, which room is affected and whether anyone has already attempted a repair. Confirm access with the resident and the building manager if the inspection involves a shared roof or terrace.",
                   "记录水印出现的时间、受影响的房间、此前是否修过。勘查涉及公共屋面或露台时，分别跟住户和物业确认进场安排。")),
                (t("Make the evidence easy to review", "让报价人看得懂现场证据"),
                 t("Have the inspector label photos by location, record measured areas and flag anything they could not inspect. Keep the initial report alongside the findings so the estimator can see which questions remain open.",
                   "勘查人员按部位标注照片，记录实测面积，并注明哪些位置暂时无法查看。把最初的报修描述和现场结果放在一起，方便报价人了解还有哪些问题待确认。")),
                (t("Agree on what the price covers", "明确报价覆盖范围"),
                 t("List the proposed repair areas, quantities, work included, exclusions and conditions that could affect the price. Keep a copy of the version the customer approves. If a second site visit changes the scope, review the revised estimate before scheduling the crew.",
                   "列出拟维修部位、工程量、包含的施工项目、未计入的项目以及可能影响费用的条件。留存客户确认的报价版本。复勘后范围改变时，先请客户确认新报价，再排施工班组。")),
            ),
            ("solutions/waterproofing", PATHS["template"]),
        ),
        "solutions/waterproofing": (
            t("Waterproofing projects and warranty", "防水施工与质保"),
            t("Coordinate a multi-visit waterproofing project. Keep the approved estimate, changes, completion evidence and warranty follow-up tied to the same site.",
              "多次进场的防水施工如何管理已确认报价、现场变更、完工凭证与质保回访，让接手的班组和售后人员都能核对施工范围。"),
            t("Keep a waterproofing project traceable across visits", "防水项目多次进场，如何衔接施工与质保？"),
            t("The customer approved repairs to one section of a roof. On the first visit, the crew finds another area that needs assessment. The office now has two decisions to track.",
              "客户确认了屋面一处区域的维修方案。班组第一次进场时，又发现旁边一处需要勘查。内勤要分别跟进原定施工和新增需求。"),
            (
                (t("Hand over the approved scope", "交底时确认施工范围"),
                 t("Give the crew the site reference, agreed work areas, approved estimate version, access arrangements and the person to call with questions. For each visit, identify the expected result and the evidence the next crew will need.",
                   "向班组交代项目地址、约定施工部位、已确认的报价版本、进场安排和问题联系人。每一次上门都写清预期结果，以及下一班组需要哪些交接凭证。")),
                (t("Track changes separately", "单独记录变更"),
                 t("Record the additional finding with its location and supporting photos. Have the responsible person review its effect on the work, cost and schedule. Keep the customer’s decision with the revised scope so the team knows exactly what was authorized.",
                   "用位置和照片说明新增发现，由负责人判断对施工范围、费用和排期的影响。把客户的决定和变更后的范围一起留存，让执行人员知道哪些项目已经获准施工。")),
                (t("Prepare for a warranty call", "为质保回访保留依据"),
                 t("Collect the completion record, acceptance date, outstanding items and agreed warranty terms by area. If another leak is reported, compare the new location with those records. A qualified reviewer should decide coverage and assign the next action.",
                   "按部位归档完工记录、验收日期、遗留事项与约定的质保条款。收到新的渗漏反馈时，先核对位置和当时的记录，再由有权限的负责人判断是否属于质保范围并安排后续处理。")),
            ),
            ("solutions/waterproofing-repair", "resources/crm-sales-fsm-operating-loop"),
        ),
    }


def _pilots(t):
    return {
        "resources/focused-fsm-pilot": (
            t("How to scope a field service pilot", "如何确定现场服务试点范围"),
            t("Pick a field service management pilot with a measurable result. Define the first handoff, select sample jobs, assign owners and agree on a decision rule.",
              "如何为现场服务管理试点选定一个可衡量的交接环节，准备样例工单，指定责任人，约定是否扩大试点的判断标准。"),
            t("Which field service workflow should you pilot first?", "第一个现场服务试点，先选哪段流程？"),
            t("Start with the last repair that made someone call the office twice. What was missing the first time? That gap can give your field service management (FSM) pilot a useful goal.",
              "回想最近一张让技师两次打回办公室的维修单。第一次交接时缺了什么？这个问题就可以成为现场服务管理（FSM）试点的目标。"),
            (
                (t("Name the decision and its owner", "写清谁来做什么决定"),
                 t("For a dispatch pilot, begin when a dispatcher has a verified customer and address. End when the assigned technician can see the correct visit and explain the job. Give schedule conflicts to a named dispatcher. Leave billing and historical migration for a later review.",
                   "以派工试点为例，从调度员核实客户和地址开始，到指定技师能看到正确的上门任务、说清本次工作为止。明确排期冲突由哪位调度员处理。结算和历史数据迁移可以留到后续评估。")),
                (t("Give the team a fair comparison", "用同一组案例对比"),
                 t("Prepare sample jobs covering a routine callout, a missing apartment number and an occupied time slot. Run the same cases through the current process and the proposed one. Record elapsed time, extra calls and unresolved exceptions in both runs.",
                   "准备普通报修、缺少门牌号、预约时段被占用三类样例。用现有方式和拟采用的流程分别处理同一批案例，两次都记录耗时、补充电话次数和未解决的异常。")),
                (t("Agree on what would justify expansion", "提前约定扩大试点的条件"),
                 t("Calculate the share of jobs that need a callback for missing details. Review that number alongside incorrect assignments and duplicate bookings. Decide beforehand which errors should stop expansion, even if the team is faster. Give each remaining issue an owner and a date for retesting.",
                   "统计因缺少信息而需要回拨的工单比例，同时检查误派和重复预约。提前约定即使处理速度提升，哪些错误仍会阻止扩大试点。每项遗留问题都指定负责人和复验日期。")),
            ),
            ("resources/fsm-pilot-in-1-2-weeks", PATHS["template"]),
        ),
        "resources/fsm-pilot-in-1-2-weeks": (
            t("A one-to-two-week FSM pilot plan", "一至两周的现场服务试点计划"),
            t("Use a sample schedule to test one field service workflow with a dispatcher and technician. Review bookings, exceptions and evidence before deciding to expand.",
              "用一份一至两周的示例日程，让调度员与技师验证一段现场服务流程，核查预约、异常和交接凭证，再决定是否扩大试点。"),
            t("A sample schedule for a one-to-two-week FSM pilot", "现场服务试点的一至两周排期示例"),
            t("This timetable assumes a test workspace, synthetic jobs and two people who can review the workflow together. Allow more time for system integration, migration or staffing. Your actual launch date depends on those decisions.",
              "这份示例日程假设已有测试工作区、模拟工单和两位能共同复盘流程的参与者。系统对接、数据迁移和人员安排需要另外预留时间，具体上线日期取决于这些事项。"),
            (
                (t("Days 1 and 2 · Set the baseline", "第 1 至 2 天，记录当前表现"),
                 t("Choose a single request, such as arranging a first visit for a leaking sink. Write down the minimum information a technician needs. Time the current process and count each occasion when someone retypes an address or calls back for missing details.",
                   "选一个具体需求，例如为厨房水槽漏水安排首次上门。列出技师出发前必须知道的信息。记录现有流程的耗时，以及重复录入地址和回拨补充信息的次数。")),
                (t("Days 3 to 5 · Run the handoff", "第 3 至 5 天，验证交接"),
                 t("Check roles, technician availability and the required completion form. Have the dispatcher assign a sample visit. Ask the technician to open it on a phone and describe the task. Try another request for the same time and review how a conflict appears.",
                   "核对角色权限、技师空档和必填完工表单。调度员派出一张模拟上门单，请技师在手机上打开并复述任务。再安排一个相同时段的请求，查看系统如何显示冲突。")),
                (t("Week 2 · Retest and decide", "第 2 周，复验并做决定"),
                 t("Repeat the exercise with a missing address and a changed time. Compare results with the baseline, document open issues and name the person who can resolve each one. Expand, revise or stop the pilot based on the evidence. Review production readiness separately before handling customer data.",
                   "再测试地址缺失和临时改约。对照最初的记录整理结果，列出未解决的问题和各自的责任人。据此决定扩大、调整或停止试点。接触真实客户数据前，还要单独评估生产环境是否就绪。")),
            ),
            ("resources/focused-fsm-pilot", PATHS["guide"]),
        ),
        "resources/voice-intake-to-work-order": (
            t("From a phone call to a work order", "从接听电话到创建工单"),
            t("Learn how to distinguish a voice intake request from a confirmed booking. Check identity, address, missing details and scheduling conflicts.",
              "设计从语音接单到维修工单的交接流程，分清客户意向和已确认预约，核对身份、服务地址、缺失信息与排班冲突。"),
            t("How to turn a repair call into a useful work order", "怎样把一通报修电话整理成可派工的工单？"),
            t("“It’s leaking again. Can you come tomorrow morning?” A dispatcher still needs to know which property, what is leaking and who can let the technician in. A voice intake pilot should make those gaps easy to spot.",
              "“又漏了，明天上午能来吗？”调度员还需要知道是哪处房屋、什么地方漏、谁能开门。语音接单试点首先要让这些信息缺口一目了然。"),
            (
                (t("Match the caller to the correct job", "先核对来电人与工单"),
                 t("Check the contact, service address and any open request at that location. A property manager may call about several sites from one phone. Ask for clarification before linking the call to an existing job or creating a new one.",
                   "核对联系人、服务地址以及该地址尚未处理完的报修。物业经理可能用同一部电话报修多个地点。信息不足时先追问，再决定关联已有工单还是新建工单。")),
                (t("Show the office what needs a decision", "把待决定事项交给内勤"),
                 t("Record the symptom, access instructions and preferred window. Flag ambiguous or urgent situations for a person to review. For routine work, check technician availability and get agreement on a specific time. Verify the reservation separately before telling the caller the visit is booked.",
                   "记录故障现象、进场说明和期望时段。情况不明或紧急时交由人工判断。常规报修要先查询技师空档，再与客户约定具体时间。单独核对排期记录后，才能告知客户已预约成功。")),
                (t("Test the handoff with sample audio", "用模拟音频验证交接"),
                 t("Runory’s voice proof of concept uses test audio. Try two similar requests and check which fields the reviewer has to correct. Count duplicates and missed handoffs. Live telephone routing, customer messaging and automatic booking require separate evaluation.",
                   "Runory 的语音概念验证使用测试音频。可以准备两条相似的报修，观察审核人需要修改哪些字段，再统计重复记录与遗漏交接。真实电话接入、客户消息发送和自动预约需要单独评估。")),
            ),
            ("voice", PATHS["template"]),
        ),
        "resources/crm-sales-fsm-operating-loop": (
            t("Connecting CRM, sales and field service", "衔接客户档案、销售与现场服务"),
            t("Connect customer records, quotes and field service orders. Follow one repair through a scope change and give the office a clear record for the next call.",
              "用一张维修单串起客户档案、报价和现场服务，处理施工范围变更，为内勤下次接听客户来电保留清晰记录。"),
            t("What should travel from a quote to a work order?", "从报价转到工单，哪些信息必须带过去？"),
            t("A customer agrees to replace one pump at a building with three. Sales needs the accepted price, dispatch needs the location, and the technician needs the exact pump. Each team needs a way to check the same agreement.",
              "一栋楼有三台水泵，客户同意更换其中一台。销售关心最终价格，调度员要知道上门地点，技师要认准具体设备。三方都需要能核对同一份约定。"),
            (
                (t("Keep customer and site identity stable", "保持客户和地点信息一致"),
                 t("Use the customer record in your CRM to identify the account, contact and service location. Check which person can authorize extra work and who will meet the technician. If the customer manages several buildings, carry the site reference into every handoff.",
                   "在客户关系管理系统（CRM）里核对客户、联系人和服务地点。确认谁有权批准增项、谁在现场接待。客户管理多栋楼时，每次交接都要带上对应地点的标识。")),
                (t("Preserve the approved quote", "保留已确认报价"),
                 t("Give the dispatcher the accepted version, equipment identifier, scope and exclusions. If the technician finds a second issue, record it separately. Ask the authorized person to decide on the extra work and retain that decision with the new estimate.",
                   "把客户确认的报价版本、设备编号、服务范围和排除项交给调度员。技师发现另一个问题时单独记录，请有权限的人决定是否增项，并将决定和新报价一并留存。")),
                (t("Close the visit with an answer for the office", "完工时让内勤知道下一步"),
                 t("The field service record should show which unit the technician worked on, the result and any follow-up. Ask a colleague to answer a sample callback using those records. Missing answers reveal exactly where your CRM, sales and field service handoffs need attention.",
                   "现场服务记录要写明技师处理了哪台设备、结果如何、还有哪些待办。请一位同事仅凭现有记录模拟接一次客户回电。答不上来的地方就是客户管理、销售和现场服务交接时需要补齐的信息。")),
            ),
            ("solutions/hvac", PATHS["solution"]),
        ),
    }


def _agents(t):
    return {
        "resources/agent-native-field-service": (
            t("Agent-native field service software", "智能体如何参与现场服务"),
            t("Test an AI agent on one field service request. Check job selection, dispatch permissions, the calendar and the handoff to a technician.",
              "从一条上门服务需求出发，检查 AI 智能体如何查找工单、遵守派工权限、核对日历，并把任务交给现场技师。"),
            t("What should an AI agent do on a repair job?", "一张维修工单，哪些工作适合交给智能体？"),
            t("Ask an agent to arrange a visit for the leaking kitchen sink. A useful evaluation follows that request all the way to the technician’s calendar. It also checks what happens when the agent runs out of information or permission.",
              "请智能体为厨房水槽漏水安排上门。评估时可以跟着这条需求一路查到技师日历，再看缺少信息或权限时，智能体如何处理。"),
            (
                (t("Use the right customer and location", "核对客户与地点"),
                 t("Give the agent two sample sites for one customer. Ask it to find the open repair and explain which record it selected. If both sites have an open request, it should ask for the address before proposing a visit.",
                   "为同一位模拟客户准备两个服务地址。让智能体查找未完成的维修单，并解释选中哪一条。两个地址都有待处理需求时，应先询问具体地址，再提出上门安排。")),
                (t("Keep dispatch decisions visible", "让派工依据看得见"),
                 t("Ask which technician is eligible and which time the customer agreed to. Review those facts with the dispatcher. In a connected workspace, an authorized agent can request a visit if the installed tools support it. Check the resulting reservation for conflicts before confirming anything to the customer.",
                   "询问哪位技师符合要求、客户同意的是哪个时间，请调度员核对依据。已连接工作区且所装工具支持时，获授权的智能体可以发起上门安排。回复客户前还要检查排班记录是否存在冲突。")),
                (t("Give the field team the final word", "现场结论由技师确认"),
                 t("The technician should see the original complaint and access details on mobile. Only the person on site can establish what failed and what work was completed. Have the agent summarize the submitted report and check that it leaves unresolved issues open.",
                   "技师应能在手机上看到最初报修内容和进场说明。故障原因与实际完成的工作由现场人员确认。让智能体根据已提交的记录整理摘要，再检查未解决的问题有没有被误写成已完成。")),
            ),
            ("agent", PATHS["guide"]),
        ),
        "resources/external-agents-for-sme-software": (
            t("External AI agents for small service teams", "小型服务团队如何使用外部智能体"),
            t("Can your service team’s AI agent help with dispatch? Start with a read-only task and compare its results with your business records.",
              "评估团队已有的 AI 智能体能否协助日常调度。从一项只读查询开始，对照业务记录检查结果，再决定开放哪些操作。"),
            t("Should your service team bring its own AI agent?", "小型服务团队适合接入自己的 AI 智能体吗？"),
            t("An owner who spends the morning on site may want a quick list of jobs still waiting for a technician. That question makes a useful first test for an agent the team already knows.",
              "一位上午要出现场的负责人，出发前想快速知道还有哪些工单没人接手。团队已经在用的智能体，可以从回答这个问题开始试用。"),
            (
                (t("Start with a question you can check", "从可核查的问题开始"),
                 t("Agree on what counts as waiting. Does it include a job with a technician assigned but a conflicting reservation? Use a few sample records and compare the agent’s answer with the dispatcher’s view. Require a record reference for every item.",
                   "先约定待处理的口径。已指定技师但排班冲突的工单算不算？用几条样例记录，对照调度员看到的结果核查智能体的回答。每一项都应能找到对应工单。")),
                (t("Review what the agent can see", "核查智能体可见范围"),
                 t("Choose a compatible client and a scoped connection to the intended workspace. Check which customer details the client will receive and whether your team approves that use. Start with read access and test that restricted records stay out of the answer.",
                   "选择兼容的客户端，按需要授权它连接指定工作区。检查客户端会接收哪些客户信息，以及团队是否允许这样使用。先授予读取权限，再验证受限记录不会出现在回答中。")),
                (t("Keep work transferable", "让其他人能接手"),
                 t("Ask a colleague to pick up the next task without the chat history. They should be able to find the same job, confirm the latest schedule and see who needs to act. Grant access to specific updates only after you can review the results.",
                   "请另一位同事在看不到聊天记录的情况下接手下一项任务。他应当能找到同一张工单、核对最新排期并明确由谁处理。团队能复核这些结果之后，再考虑授权具体的修改操作。")),
            ),
            ("resources/enterprise-ai-system-of-record", "security"),
        ),
        "resources/configuration-before-code": (
            t("Configuration before code generation", "配置与代码生成的选择"),
            t("Decide whether a field service request needs an existing command, a workspace extension or new code. See how to add and verify a custom field.",
              "从一个现场服务自定义字段的例子，判断需求适合调用现有命令、配置工作区扩展还是开发新功能，并了解如何验证变更。"),
            t("When should you configure a workflow before writing code?", "哪些现场服务需求可以先用配置解决？"),
            t("A dispatcher asks for a way to tell whether building access has been arranged. Before asking an agent to write code, find out how the team will use that answer.",
              "调度员希望一眼看到物业是否已同意进场。在让智能体写代码前，先弄清团队会怎样使用这个信息。"),
            (
                (t("Check the existing workflow", "查看现有流程"),
                 t("If this is a note about one visit, the current work order may already have a suitable place for it. If dispatchers need to find every job awaiting access, inspect the installed fields and available filters together. Check whether another team already records the same decision.",
                   "如果只是某次上门的备注，现有工单可能已有合适的位置。如果调度员要找出所有等待进场确认的任务，就要一起检查已安装的字段和筛选条件，看看其他团队是否已经在记录这项决定。")),
                (t("Preview a workspace change", "先预览工作区变更"),
                 t("Where the object permits extensions, propose a field with clear values for pending and confirmed access. Review the field and affected views before approval. Decide how untouched historical records will appear. Test one new order and one old order with the dispatcher.",
                   "对象允许扩展时，可以提出新增字段的方案，区分待确认和已确认。审批前预览字段和受影响的视图，明确未填写的历史记录如何展示。再请调度员分别核对一张新工单和一张旧工单。")),
                (t("Identify the engineering work", "识别需要研发的部分"),
                 t("If a building management system must authorize entry, document the integration separately. Define who can send a request, what happens when the service is unavailable and how the office confirms the final decision. A visible field alone cannot enforce that process.",
                   "如果还需要外部物业系统审批，就把对接需求单列出来。明确谁可以发起请求、外部服务不可用时怎样处理、内勤如何确认最终结果。仅增加一个显示字段无法保证这套流程得到执行。")),
            ),
            ("resources/claude-code-vs-runory", "agent"),
        ),
        "resources/claude-code-vs-runory": (
            t("Claude Code and Runory for workflow changes", "用 Claude Code 和 Runory 调整流程"),
            t("Compare a custom code change with a Runory workspace extension for one dispatch request. Learn when a coding agent can use the existing product interface.",
              "围绕同一个派工需求，比较直接修改自建应用代码和配置 Runory 工作区扩展两条路径，了解编程智能体何时能复用现有产品接口。"),
            t("Changing a dispatch view with Claude Code and Runory", "如何用 Claude Code 和 Runory 调整派工视图"),
            t("Suppose a dispatcher wants to see which jobs need a call before arrival. Claude Code can help with either approach below. The choice depends on what your application already supports.",
              "假设调度员希望看到哪些任务需要在到达前致电客户。下面两种方式都可以请 Claude Code 协助，选择取决于现有应用支持哪些能力。"),
            (
                (t("If you maintain a custom application", "团队自行维护应用时"),
                 t("Ask the coding agent to find where the preference is stored and how the dispatch list is built. If the field is missing, review a proposed schema change, its treatment of old orders and tests for users with different roles. Plan how to deploy and support the change.",
                   "让编程智能体查找这项要求存在哪里、派工列表如何生成。若缺少字段，要审核数据结构变更方案、旧工单处理方式和不同权限下的测试结果，同时安排发布和后续维护。")),
                (t("If you have a Runory workspace", "团队已有 Runory 工作区时"),
                 t("Connect a compatible client through the Model Context Protocol (MCP). Inspect the installed fields and view extension points. Where supported, preview a field or filter change, obtain approval and verify it in the dispatcher’s view. Keep the proposed change inside the workspace.",
                   "通过模型上下文协议（MCP）连接兼容客户端，查看已安装的字段和视图扩展点。在支持的范围内，预览字段或筛选项的变更，获得批准后在调度员视图中验证。将改动限定在当前工作区。")),
                (t("Apply the same acceptance test", "采用相同的验收方法"),
                 t("Try jobs marked yes, no and unknown. Ask the dispatcher to find the right list and verify that changing the view sends no calls or messages. If automatic calling is also required, evaluate that separate integration before estimating the work.",
                   "分别用需要致电、无须致电、尚未确认三种工单来验收。请调度员找出目标任务，并核实修改视图不会发起呼叫或发送消息。如果还要自动拨号，估算工作量前应另行评估对接方案。")),
            ),
            ("resources/configuration-before-code", "resources/agent-token-efficiency"),
        ),
    }


def _engineering(t):
    return {
        "resources/runory-agent-architecture": (
            t("Runory agent architecture and MCP", "Runory 智能体架构与 MCP"),
            t("Follow a service visit request from an external AI agent through Runory’s MCP tools to a command receipt and calendar check. See what each step proves.",
              "追踪一条上门安排请求如何从外部 AI 智能体经过 Runory 的 MCP 工具进入业务命令，并了解命令回执与日历核对分别能确认什么。"),
            t("How an external agent requests a service visit in Runory", "外部智能体怎样在 Runory 中安排一次上门？"),
            t("The agent interprets the request. Runory checks the action against the connected workspace. A dispatcher can then compare the result with the calendar. Here is how to trace that sequence when the required tools are installed.",
              "智能体理解用户意图，Runory 在连接的工作区内校验操作，调度员再对照日历检查结果。所需工具已安装时，可以按以下顺序核查。"),
            (
                (t("Discover the installed capabilities", "先确认已安装的能力"),
                 t("Start with the tools advertised by the connected Model Context Protocol (MCP) server. Where available, workspace.capabilities describes installed contracts and record.commands shows declared actions for a visible record. Use the actual tool schema for inputs. A listed action still requires authorization when it runs.",
                   "先查看当前连接的模型上下文协议（MCP）服务提供哪些工具。如果支持，workspace.capabilities 可查询已安装的能力契约，record.commands 可查看当前可见记录声明的操作。输入以实际工具定义为准，执行时仍需通过授权校验。")),
                (t("Submit the agreed visit", "提交已约定的上门安排"),
                 t("Check the current work order version, technician record, dispatch resource and required completion form. With permission and an agreed time window, the agent can call work_order.create_visit. Include the time zone and keep a unique idempotency key for this request so a retry can be recognized.",
                   "检查工单当前版本、技师档案、派工资源和必填完工表单。有相应权限且已约定时间后，智能体可调用 work_order.create_visit。时间要带时区，为本次请求保留唯一的幂等键，以便识别重试。")),
                (t("Compare the receipt with the schedule", "对照回执和排班结果"),
                 t("The command receipt identifies the recorded operation. A follow-up read checks current records. A scheduled visit can still have a conflicting reservation. Report that conflict for review and verify customer agreement separately.",
                   "命令回执标识已记录的操作，随后回读可检查当前记录。即使上门任务显示已排期，日历预约仍可能存在冲突。遇到冲突要交给调度员复核，并单独核实客户是否确认。")),
            ),
            ("agent", "docs"),
        ),
        "resources/enterprise-ai-system-of-record": (
            t("AI and the business system of record", "AI 与权威业务记录"),
            t("When AI helps with scheduling, distinguish a customer request from an accepted change and verify the latest reservation without chat history.",
              "AI 协助改约时，如何区分客户请求和生效变更，确定各项业务事实应记录在哪里，并在没有聊天记录的情况下核实最新预约。"),
            t("Where should an AI-assisted business keep its records?", "有了 AI 助手，业务记录应该存在哪里？"),
            t("At 9 a.m. a customer asks to move a visit to Friday. At 10 a.m. the next dispatcher sees a Thursday appointment. To answer the customer, the dispatcher needs to know what actually changed.",
              "早上九点，客户提出把预约改到周五。十点，接班的调度员看到的仍然是周四。要给客户准确答复，得先弄清到底发生了什么。"),
            (
                (t("Decide which record answers each question", "明确每个问题以什么记录为准"),
                 t("The conversation captures the customer’s request. The work order identifies the job. The current reservation establishes which technician and time are held. Store the agreement, responsible person and relevant identifiers where your team can retrieve them under its access rules.",
                   "通话记录说明客户提出了什么要求，工单标明是哪项任务，当前预约记录说明占用了哪位技师的哪个时段。将客户确认、负责人和相关编号保存在团队可按权限查阅的位置。")),
                (t("Make the change traceable", "让变更有迹可循"),
                 t("If the agent proposes Friday, have the dispatcher check the customer’s agreement and availability. After an authorized change, verify both the new reservation and the old slot. Record who made the decision, when it happened and which request it resolved.",
                   "智能体建议改到周五时，请调度员核对客户意愿和可用时间。获授权的变更完成后，同时核查新预约和旧时段。记录谁在何时做了决定、解决了哪条请求。")),
                (t("Test the next shift", "用换班来验收"),
                 t("Close the chat. Ask a colleague to identify the active visit, explain why it moved and tell whether the customer still needs a call. Any answer that depends on the previous agent’s memory signals a missing business record.",
                   "关闭聊天窗口，请接班同事找出当前有效的预约，解释为什么改约，并判断是否还需要致电客户。如果某个问题只能靠上一个智能体的记忆回答，就说明业务记录仍有缺口。")),
            ),
            ("resources/governed-agent-runtime", "resources/crm-sales-fsm-operating-loop"),
        ),
        "resources/governed-agent-runtime": (
            t("How a governed agent runtime works", "运行时如何校验智能体操作"),
            t("Check an agent’s permission, record version and retry behavior with a sample service visit. Review what a runtime should enforce before a schedule changes.",
              "用一次模拟上门任务检查智能体的权限、记录版本和重试行为，了解变更排班之前业务运行时需要执行哪些校验。"),
            t("What should a runtime check before an agent books a visit?", "智能体派工前，业务运行时需要校验什么？"),
            t("Two dispatchers may have the same work order open. An agent can propose a time that looked available a minute ago. Use these cases to evaluate the checks that run when a change reaches the business system.",
              "两位调度员可能同时打开同一张工单。智能体提议的时间在一分钟前还有空。可以用以下情形检查变更提交到业务系统时实际生效的规则。"),
            (
                (t("Who can make the change?", "谁有权执行？"),
                 t("In a test workspace, compare a viewer with an authorized dispatcher. Reading the work order should grant no additional permission to assign it. Check that the runtime verifies the caller, workspace, record visibility and business permission at execution time.",
                   "在测试工作区里比较只读访客和获授权的调度员。能够查看工单不代表有权派工。执行时应核对调用者身份、工作区、记录可见范围和业务权限。")),
                (t("Is the request still current?", "请求依据是否仍然有效？"),
                 t("Have one dispatcher update the sample order after the agent reads it. Try the proposed change against the earlier version. Check that a stale request cannot silently replace newer work. Read the latest details and ask for a fresh decision if the plan has changed.",
                   "智能体读取样例工单后，请一位调度员更新工单。再基于旧版本提交原方案，检查过期请求是否会覆盖新工作。重新读取最新信息，如果方案受到影响，就请负责人再次决定。")),
                (t("What happens after a lost response?", "响应丢失后怎么办？"),
                 t("For a supported command, retry the same request with the original idempotency key. Compare the receipt and the resulting reservation to check for duplicates. A changed request needs its own key and authorization. Review conflicts before promising a visit.",
                   "对于支持幂等的命令，用原幂等键重试同一请求。对照回执和排班记录检查是否重复。变更后的请求需要独立的键和授权。向客户承诺上门前，仍应检查排期冲突。")),
            ),
            ("resources/runory-agent-architecture", "security"),
        ),
        "resources/agent-token-efficiency": (
            t("How to measure agent token efficiency", "如何衡量智能体的 Token 使用效率"),
            t("Compare two approaches to an AI-assisted workflow change. Measure input and output tokens, retries, time and correctness using the same sample jobs.",
              "用同一组样例工单比较两种 AI 辅助流程调整方式，分别测量输入输出 Token、重试次数、耗时和任务正确性。"),
            t("What affects token use in a field service workflow?", "哪些因素影响现场服务流程的 Token 消耗？"),
            t("An agent might read application code to change a dispatch list, or inspect a workspace’s available filters. Either route can require several rounds of clarification and testing. Measure the whole task to find out where the cost comes from.",
              "调整派工列表时，智能体可能要阅读应用代码，也可能只需检查工作区提供的筛选条件。两条路径都可能需要多轮澄清和测试。测量整个任务才能知道成本花在了哪里。"),
            (
                (t("Fix the outcome first", "先约定相同的结果"),
                 t("Ask each approach to show tomorrow’s jobs that require a call before arrival. Use the same model, starting data, time zone and permissions. Prepare a list of expected results, including jobs where the call preference is unknown. Decide in advance how to treat setup work.",
                   "要求两种方式都能列出明天上门前需要致电的任务。使用相同的模型、初始数据、时区和权限。提前准备预期结果，包含尚未确认是否需要致电的工单。预先约定初始化工作如何计入成本。")),
                (t("Count every attempt", "记录每一次尝试"),
                 t("Capture input, cached input and output tokens using the provider’s usage report. Account for cached input only once if the provider includes it in the total. Track tool responses, retries, elapsed time and human corrections. Record failed attempts alongside successful ones.",
                   "根据服务商的用量报告分别记录输入、缓存输入和输出 Token。若输入总量已包含缓存部分，统计时要避免重复计算。同时记录工具返回、重试、耗时和人工纠正。失败的尝试也要保留。")),
                (t("Report quality next to cost", "同时报告质量和成本"),
                 t("Repeat with fresh sessions. Publish the number of runs, success rate, median usage and range. Divide total tokens across all attempts by the number of verified successes, reporting zero successes explicitly if none pass. This is a benchmark design. No measured Runory savings are claimed here.",
                   "使用新会话重复测试，公布运行次数、成功率、用量中位数和范围。将全部尝试消耗的 Token 除以验收通过次数。若没有一次通过，直接报告零次成功。这是一套测试方法，目前没有给出 Runory 的实测节省比例。")),
            ),
            ("resources/claude-code-vs-runory", "resources/configuration-before-code"),
        ),
        "resources/ai-software-productionization-gap": (
            t("Production readiness for AI-generated software", "AI 生成软件的上线准备"),
            t("Before deploying an AI-generated field service app, test record ownership, role boundaries, migration, recovery and support.",
              "AI 生成的现场服务应用上线前，如何在测试环境检查记录归属、角色权限、历史数据迁移、故障恢复和日常支持。"),
            t("Is your AI-generated field service app ready for daily use?", "AI 生成的现场服务应用能交给团队日常使用了吗？"),
            t("A prototype can show a dispatcher assigning a job in seconds. Before handing it to a team, find out who can undo a mistake, who supports the application and which records survive an upgrade.",
              "原型可以演示调度员几秒钟完成派工。交给团队使用前，还要弄清谁能纠正错误、谁负责日常支持、升级后哪些记录能完整保留。"),
            (
                (t("Test with different people", "用不同角色验证"),
                 t("Give a dispatcher and two technicians separate test identities. Verify the work each person can see and the actions each can take. Review what happens when a job moves to a different technician or a team member loses access. Check the stored result as well as the screen.",
                   "给调度员和两位技师分别准备测试身份，核查每个人能看哪些任务、能做哪些操作。测试改派和成员权限收回后的结果。既要看界面，也要核对系统实际保存的状态。")),
                (t("Rehearse an upgrade and recovery", "演练升级和恢复"),
                 t("Use a disposable environment with representative orders and historical forms. Test the migration and restore a backup into a separate instance. Compare counts, assignments and past completion reports. Write down how long recovery took and what still required manual repair.",
                   "在可重建的测试环境准备有代表性的工单和历史表单。演练迁移，再将备份恢复到独立实例。核对数量、人员分配和历次完工报告，记录恢复耗时以及仍需人工修复的内容。")),
                (t("Give operations a release decision", "让运营负责人有依据做上线决定"),
                 t("Name a support contact and agree on when to pause the rollout. List the version tested, unresolved issues and evidence for each critical workflow. An engineering preview can help evaluate a design. Your team still needs to assess the intended production deployment.",
                   "明确支持联系人，约定暂停推广的条件。列出已测试的版本、未解决的问题和每个关键流程的验收依据。工程预览版可用于验证设计，实际生产部署仍需团队单独评估。")),
            ),
            ("resources/vibe-coding-to-governed-business-systems", "security"),
        ),
        "resources/vibe-coding-to-governed-business-systems": (
            t("From vibe coding to auditable business systems", "从编程原型到可审计的业务系统"),
            t("Turn an AI-built dispatch prototype into a testable workflow. Define what a button changes, review permissions and verify the saved records.",
              "把 AI 辅助开发的派工原型整理成可验证的业务流程，明确按钮改变哪些记录，检查权限，并核实同事能够追溯的操作凭证。"),
            t("From vibe coding to a dispatch workflow you can audit", "把快速生成的原型变成可追溯的派工流程"),
            t("A prototype has a button labeled “Assign technician.” Before connecting it to a real team, ask the dispatcher what they expect to happen when they press it. The answer is your first acceptance test.",
              "原型上有一个“指派技师”按钮。交给真实团队之前，问问调度员按下它之后应该发生什么。这个回答就可以写成第一条验收用例。"),
            (
                (t("Write down the business effect", "写清业务结果"),
                 t("For a sample repair, list the work order, technician, location and agreed time. Decide whether the action creates a visit, reserves calendar time or also contacts a customer. Separate each effect so the interface can report precisely what succeeded and what still needs attention.",
                   "选一张模拟维修单，列出工单、技师、地点和约定时间。明确点击后会创建上门任务、占用日历时段，还是还要联系客户。逐项区分，界面才能准确说明哪些已成功、哪些仍需处理。")),
                (t("Connect the supported action", "对接已有的业务操作"),
                 t("Inspect the capabilities installed in your test workspace. Where a business command covers the request, use its documented inputs, permissions and version checks. If a needed effect is missing, give it a separate engineering task and leave it out of the success message.",
                   "检查测试工作区已安装的能力。已有业务命令能覆盖需求时，遵循命令定义的输入、权限与版本校验。缺少的能力单独列为研发任务，成功提示中只展示已实现的结果。")),
                (t("Ask someone else to reconstruct the decision", "请另一位同事复核"),
                 t("Run the example with an available slot and then with a conflict. Have a colleague identify the actor, requested time, resulting visit and current reservation from the saved records. If they need the original chat to explain an outcome, improve the record before expanding the prototype.",
                   "先用空闲时段测试，再试一次冲突时段。请同事从保存的记录中找出操作人、请求时间、生成的上门任务和当前排班。如果必须翻看最初的对话才能解释结果，就先补齐记录，再扩大原型范围。")),
            ),
            ("resources/ai-software-productionization-gap", "resources/runory-agent-architecture"),
        ),
    }
