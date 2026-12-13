"""A public, local-only walkthrough and the protected Acme workspace entrance."""
from pathlib import Path
import shutil

from homepage import STATIC, UI, footer, header

LIVE = "https://demo.getrunory.com/demo"
ASSETS = "/marketing/demo-v1"


def render(lang):
    def t(en, zh):
        return en if lang == "en" else zh

    title = t("Interactive field service demo | Runory", "现场服务互动演示｜Runory")
    intro = t("Try a repair job with the Acme team below. No sign-in needed.",
              "在下方跟随 Acme 团队完成一笔维修工单，无需登录。")
    team = [
        ("lisa-wang", "Lisa Wang", t("Dispatcher", "调度员"), t("Schedule a visit", "安排上门")),
        ("david-park", "David Park", t("Technician", "技师"), t("Record the work", "填写现场记录")),
        ("alex-morgan", "Alex Morgan", t("Owner", "负责人"), t("Review the report", "审核完工报告")),
    ]
    people = "".join(
        f'<li><img src="{ASSETS}/{file}.webp" alt="" width="44" height="44">'
        f'<div><strong>{name}</strong><small>{role}</small><span>{action}</span></div></li>'
        for file, name, role, action in team
    )
    def row(label, value):
        return f'<div><dt>{label}</dt><dd>{value}</dd></div>'

    def next_button(label, back=True):
        previous = f'<button type="button" data-back>← {t("Back", "上一步")}</button>' if back else ''
        return f'<div class="tour-controls" hidden>{previous}<button type="button" class="button" data-next>{label} <span aria-hidden="true">→</span></button></div>'

    # Based on the synthetic Northline records in packages/platform-core/src/demo-fixture.ts.
    site = t("Northline Service Depot", "Northline 服务站")
    equipment = t("Rooftop HVAC unit", "屋顶空调机组")
    location = row(t("Site", "服务地点"), f"{site} · 42 Harbor Lane")
    work = t("Replaced the air filter and cleaned the condenser coils.", "更换空气滤芯，清洗冷凝器盘管。")
    result = t("Cooling is back in range. No active faults.", "制冷恢复正常，未发现其他故障。")
    time = f'<span data-time>{t("Friday", "周五")}</span>'
    visit = row(t("Visit", "上门时间"), time)
    times = "".join(f'<label><input type="radio" name="slot" value="{t("Friday", "周五")} {slot}"{checked}><span>{slot}</span></label>'
                    for slot, checked in (("09:00–10:00", " checked"), ("13:00–14:00", "")))
    return f'''<!doctype html>
<html lang="{UI[lang]["lang"]}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><meta name="description" content="{intro}">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="https://getrunory.com/{lang}/demo/">
<link rel="stylesheet" href="{STATIC}/home.css"><link rel="stylesheet" href="{ASSETS}/demo.css">
<script defer src="{ASSETS}/demo.js"></script></head>
<body><a class="skip" href="#main">{UI[lang]['skip']}</a>{header(lang, "demo/")}
<main id="main" class="tour wrap">
<div class="tour-intro"><div>
<h1>{t("From call to completion", "从接到报修到完工交付")}</h1><p>{intro}</p></div>
<div class="live"><a class="button" href="{LIVE}" aria-describedby="access" target="_blank" rel="nofollow noopener noreferrer">{t("Open live demo", "进入演示系统")} <span class="external-icon" aria-hidden="true"></span></a>
<small id="access">{t("For authorized Vercel users", "需获得 Vercel 访问授权")}</small></div></div>
<div class="workspace">
<div class="workspace-bar"><strong>Acme Service Co.</strong><span>{t("Guided demo", "互动示例")}</span>
<button type="button" data-reset hidden>{t("Start over", "重新开始")}</button></div>
<div class="tour-grid">
<ol class="team" aria-label="{t('People on this job', '本次服务团队')}">{people}</ol>
<div class="job">
<section data-panel>
<p class="kicker">01 / 03 &nbsp; · &nbsp; {t("Service call", "客户来电")}</p>
<h2 tabindex="-1">{t("“The rooftop unit isn’t cooling.”", "“楼顶的空调不制冷了。”")}</h2>
<p class="context">Maya Chen &nbsp;·&nbsp; Northline Property Services</p>
<dl>{location}{row(t("Equipment", "设备"), equipment)}
{row(t("AI match", "AI 推荐"), t("David Park · HVAC · North district", "David Park · 暖通技师 · 北区"))}</dl>
<fieldset hidden><legend>{t("Pick a Friday slot for David", "为 David 选择周五上门时段")}</legend>{times}</fieldset>
{next_button(t("Schedule visit", "确认派工"), False)}
</section>
<section data-panel>
<p class="kicker">02 / 03 &nbsp; · &nbsp; {t("Field visit", "上门服务")}</p>
<h2 tabindex="-1">{t("Record the repair", "填写维修记录")}</h2>
<p class="context">{t("David Park · Check in at reception for roof access.", "David Park · 请先到前台登记，再前往屋顶。")}</p>
<dl>{location}{visit}{row(t("Work performed", "维修内容"), work)}{row(t("Part used", "使用配件"), t("1 filter kit", "滤芯套件 1 套"))}</dl>
<label class="verify" hidden><input type="checkbox" name="verified">{t("I verified normal cooling and no active faults.", "我已确认制冷正常，无其他故障。")}</label>
{next_button(t("Submit for review", "提交审核"))}
</section>
<section data-panel>
<p class="kicker">03 / 03 &nbsp; · &nbsp; {t("Customer handoff", "客户交接")}</p>
<h2 tabindex="-1">{t("Review Maya’s service report", "审核交给 Maya 的完工报告")}</h2>
<p class="context">{t("Alex Morgan · Review the technician’s findings before approval.", "Alex Morgan · 核对技师提交的维修记录与检测结果。")}</p>
<dl>{row(t("Technician", "技师"), "David Park")}{visit}{row(t("Repair", "维修内容"), work)}{row(t("Test result", "检测结果"), result)}</dl>
{next_button(t("Approve report", "确认报告"))}
</section>
<section data-panel>
<p class="kicker">{t("Approved", "已审核")}</p>
<h2 tabindex="-1">{t("Report ready for Maya", "给 Maya 的报告已就绪")}</h2>
<p class="context">{t("This sample ends here. No message was sent.", "演示到此结束。未向任何人发送消息。")}</p>
<dl>{location}{visit}{row(t("Technician", "技师"), "David Park")}{row(t("Approved by", "审核人"), "Alex Morgan")}</dl>
<a class="button" href="/{lang}/templates/repair-work-order/">{t("Explore the work order template", "查看维修工单模板")} <span aria-hidden="true">→</span></a>
</section>
</div></div></div>
<p class="sample-note">{t("This guided demo uses fictional records. Your changes stay on this page and reset on reload.", "互动演示使用虚构数据，操作仅在当前页面生效，刷新即可重置。")}</p>
</main>{footer(lang)}</body></html>'''


def write_demo(site):
    assets = site / ASSETS.lstrip("/")
    assets.mkdir(parents=True)
    for name in ("demo.css", "demo.js", "lisa-wang.webp", "david-park.webp", "alex-morgan.webp"):
        shutil.copyfile(Path(__file__).parent / "static" / name, assets / name)
    with (site / "_redirects").open("a", encoding="utf-8") as rules:
        rules.write("\n/demo /en/demo/ 308\n/demo/ /en/demo/ 308\n")
        for lang in UI:
            directory = site / lang / "demo"
            directory.mkdir()
            (directory / "index.html").write_text(render(lang), encoding="utf-8")
            rules.write(f"/{lang}/demo /{lang}/demo/ 308\n")
