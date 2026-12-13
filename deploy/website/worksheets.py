"""Public worksheets. Both the printed copy and clipboard use the visible field list."""
from html import escape

from homepage import REPO, TAG

FORM = f"{REPO}/blob/{TAG}/catalog/packs/fsm-pack/manifest.yaml#L142-L223"
REPORT = f"{REPO}/blob/{TAG}/catalog/modules/runory.service-report/manifest.yaml"


def pages(lang):
    en = lang == "en"
    return {
        "hub": {
            "label": "Field service templates" if en else "现场服务模板",
            "title": "Field Service Templates for Repair Teams | Runory" if en else "现场服务模板与维修表单 | Runory",
            "description": (
                "Choose a repair work order for dispatch or a field service report for handoff. Copy or print the blank forms and compare them with two worked examples."
                if en else "从接单派工到上门交付，为调度员和技师提供可复制、打印的空白维修工单和完工报告，附水槽漏水与空调维修填写示例。"
            ),
        },
        "report": {
            "label": "Field service report template" if en else "现场服务报告模板",
            "title": "Field Service Report Template with HVAC Example | Runory" if en else "现场服务报告模板与空调维修示例 | Runory",
            "description": (
                "Copy or print a blank field service report. Follow a rooftop HVAC repair from the technician’s notes and test results to a draft for customer review."
                if en else "复制或打印空白现场服务报告，参照屋顶空调维修示例记录维修内容、用料、检测结果和后续安排，再整理成供负责人审核的客户报告。"
            ),
        },
    }


FIELDS = {
    "template": (
        ("Work order reference", "工单编号"),
        ("Customer / site contact", "客户及现场联系人"),
        ("Callback number", "回电号码"),
        ("Service address / unit", "服务地址及门牌"),
        ("Equipment / location", "设备及位置"),
        ("Reported issue / urgency", "客户描述及紧急程度"),
        ("Access instructions for this visit", "本次进场说明"),
        ("Preferred dates and times / time zone", "期望上门时段及时区"),
        ("Technician / required skills", "技师及所需技能"),
        ("Agreed date / start / end / time zone", "约定日期、起止时间及时区"),
        ("Visit reference / calendar status", "上门任务编号及排期状态"),
        ("Confirmed with / by / when", "与谁确认、经办人及确认时间"),
    ),
    "report": (
        ("Work order / visit reference", "工单及上门任务编号"),
        ("Customer / service site", "客户及服务地点"),
        ("Technician / visit date and time", "技师及上门日期和时间"),
        ("Equipment / location", "设备及位置"),
        ("Reported issue", "客户报修内容"),
        ("Technician’s findings", "现场检查结果"),
        ("Work performed", "维修内容"),
        ("Parts / quantities", "用料及数量"),
        ("Tests performed / observed results", "检测项目及实测结果"),
        ("Equipment status after service", "维修后设备状态"),
        ("Evidence reference", "现场凭证编号"),
        ("Follow-up / responsible person / due date", "后续事项、责任人及期限"),
        ("Customer acknowledgment, if obtained", "客户确认情况（如有）"),
        ("Reviewer / decision / date", "审核人、结论及日期"),
    ),
}


def worksheet(lang, key, assets):
    en = lang == "en"
    title, note = {
        "template": (
            "Repair work order" if en else "维修工单",
            "Check the technician’s calendar before confirming the visit." if en else "请先核实技师日历，再确认上门时间。",
        ),
        "report": (
            "Field service report" if en else "现场服务报告",
            "Leave unverified items open. A contact name alone does not establish sign-off."
            if en else "未核实的事项请保留为待确认。仅有联系人姓名不能视为已签收。",
        ),
    }[key]
    rows = "".join(f"<li>{escape(pair[0 if en else 1])}</li>" for pair in FIELDS[key])
    return f'''<section class="worksheet" id="blank" aria-labelledby="worksheet-title">
<h2 id="worksheet-title">{title}</h2>
<p>{'Copy the blank form into your notes or print a paper copy.' if en else '可复制到自己的文档中填写，也可直接打印。'}</p>
<div class="actions" hidden>
<button type="button" data-copy class="button">{'Copy blank form' if en else '复制空白表'}</button>
<button type="button" data-print>{'Print' if en else '打印'}</button>
<button type="button" data-fields aria-expanded="false" aria-controls="worksheet-fields">{'Show fields' if en else '查看字段'}</button>
<span role="status"></span></div>
<ol id="worksheet-fields">{rows}</ol>
<small>{note}</small></section><script defer src="{assets}/worksheet.js"></script>'''


def collection(lang, paths):
    def t(en, zh):
        return en if lang == "en" else zh

    cards = (
        ("template", t("Before the visit", "上门前"), t("Repair work order", "维修工单"),
         t("A tenant reports a leaking sink. Record the unit, access instructions and preferred time. Keep the confirmed reservation separate from the request.",
           "住户来电报修水槽漏水。登记房号、进场说明和期望时段，再单独核实技师日历和已确认的排期。")),
        ("report", t("After the visit", "上门后"), t("Field service report", "现场服务报告"),
         t("A technician restores cooling at a service depot. Capture the work, parts and test results, then prepare a short report for the customer.",
           "技师修好了服务站的空调。记录维修内容、更换的配件和检测结果，再整理出一份给客户的完工报告。")),
    )
    links = "".join(
        f'''<a class="sheet" href="/{lang}/{paths[key]}/"><span class="sheet-meta">{phase}</span>
<h2>{title} <span aria-hidden="true">→</span></h2><p>{summary}</p></a>'''
        for key, phase, title, summary in cards
    )
    return f'''<div class="collection"><h1>{t('Field service templates', '现场服务模板')}</h1>
<p>{t('Choose the sheet you need for this visit. Each includes a fictional example and a blank form you can copy or print without signing in.',
      '按本次上门所处的阶段选表。每份模板都附有虚构的填写示例，空白表无需登录即可复制或打印。')}</p>
<div class="sheet-list">{links}</div></div>
<section class="try-repair"><div><h2>{t('Connect the two records', '把两张表关联起来')}</h2>
<p>{t('Keep the same work order number for a return trip on the same repair. Give each visit its own reference and report so the next technician can see what changed.',
      '同一次维修需要再次上门时，沿用原工单编号。每次上门单独编号并填写报告，接手的技师就能查清每次做过什么。')}</p></div>
<div class="try-links"><a href="/{lang}/demo/tour/">{t('Try a sample repair', '分步体验空调维修')} →</a>
<a href="/{lang}/{paths["solution"]}/">{t('Follow the repair workflow', '查看维修流程')} →</a>
<a href="/{lang}/{paths["guide"]}/">{t('Set up a workspace with AI', '用 AI 搭建工作区')} →</a></div></section>'''


def field_report(lang, paths, assets):
    def t(en, zh):
        return en if lang == "en" else zh

    # Use the same fictional repair as the public tour. The worksheet also
    # includes handoff notes that do not map 1:1 to a Runory form.
    example = (
        (t("Site", "服务地点"), t("Northline Service Depot", "Northline 服务站")),
        (t("Technician", "技师"), "David Park"),
        (t("Issue", "报修内容"), t("Rooftop unit not cooling", "屋顶空调不制冷")),
        (t("Work", "维修内容"), t("Replaced filter and cleaned condenser coils", "更换滤芯，清洗冷凝器盘管")),
        (t("Parts", "用料"), t("1 filter kit", "滤芯套件 1 套")),
        (t("Result", "检测结果"), t("Cooling in range. No active faults.", "制冷正常，暂无故障。")),
    )
    rows = "".join(f"<div><dt>{label}</dt><dd>{value}</dd></div>" for label, value in example)
    return f'''<div class="lead"><div>
<h1>{t("Field service report template", "现场服务报告模板")}</h1>
<p>{t("Record what the technician found, what they changed and how they checked the result. Give the reviewer enough detail to decide whether the customer needs a return visit.",
      "记录现场发现、处理措施和复测结果，方便负责人判断是否需要再次上门。")}</p>
<div class="actions"><a class="button" href="#blank">{t("Get the blank report", "获取空白报告")} ↓</a>
<a href="/{lang}/demo/tour/">{t("Try this HVAC repair", "体验这次空调维修")}</a></div></div>
<aside class="sheet"><div class="sheet-meta">{t("Fictional example · Acme Service Co.", "虚构示例 · Acme Service Co.")}</div>
<h2>{t("Rooftop HVAC repair", "屋顶空调维修")}</h2><dl>{rows}</dl></aside></div>
{worksheet(lang, "report", assets)}
<div class="explanation">
<section><h2>{t("What goes in the customer’s report?", "给客户的报告怎么写？")}</h2><div>
<p>{t("“We replaced the air filter and cleaned the condenser coils on the rooftop unit. Cooling was back in range during our check, and we saw no active faults.”",
      "“我们更换了屋顶空调机组的空气滤芯，清洗了冷凝器盘管。现场复测时制冷已恢复正常，未发现当前故障。”")}</p>
<p>{t("This draft sticks to David’s observations. Alex, the owner, checks it against the visit record before sharing. If David could not test the unit, say so and name the person who will arrange a follow-up.",
      "这份草稿只写 David 实际记录的内容。负责人 Alex 先对照上门记录审核，再交给客户。若 David 当时无法复测，应注明原因，并写清由谁安排后续检查。")}</p>
<div class="actions"><a href="/{lang}/demo/tour/">{t("Walk through the review", "体验报告审核")}</a></div></div></section>
<section><h2>{t("How does this fit in Runory?", "如何对应 Runory 的完工表单？")}</h2><div>
<p>{t("Use the worksheet as a writing aid. Runory’s standard visit checklist asks for inspection checks, work performed, equipment status after service and a result photo. Parts and customer signature are optional in that version. Check the form assigned to your visit before submitting.",
      "这份空白表可辅助记录。Runory 标准上门完工表单要求完成现场检查，填写维修内容和维修后设备状态，并提供结果照片。该版本允许选填用料和客户签名。提交前，请核对本次任务实际使用的表单。")}</p>
<p>{t("Keep the service summary and resolution tied to the correct work order and visit. An authorized reviewer should check the latest record and remove private access instructions before sharing the report.",
      "将服务摘要和处理结果关联到对应工单及上门任务。交付前由有权限的审核人核对最新记录，移除门禁等私人信息。")}</p>
<div class="actions"><a href="/{lang}/{paths["template"]}/">{t("Repair work order template", "维修工单模板")}</a>
<a href="{FORM}">{t("Visit checklist", "上门完工表单")}</a><a href="{REPORT}">{t("Service report fields", "服务报告字段")}</a></div>
</div></section></div>'''
