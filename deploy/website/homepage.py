"""Bilingual Runory homepage markup and copy."""
import json
from html import escape
from explore import render_explore

STATIC = '/marketing/story-v1'
REPO = 'https://github.com/franksunye/runory'
# Pin the published bundle, its guide and matching source examples together.
PREVIEW_COMMIT = '636149ae839975e97141e68f48febe20a89b53ec'
TAG = f'self-host-preview-{PREVIEW_COMMIT}'
PREVIEW = f'{REPO}/releases/tag/{TAG}'
INSTALL = f'{REPO}/releases/download/{TAG}/AGENT-INSTALL.md'
FIGURES = {
    'intake': ((1568, 1003), (607, 560)),
    'booking': ((1568, 1003), (385, 625)),
    'handoff': ((1568, 1003), (468, 550)),
    'rules': ((1552, 1013), (662, 780)),
}

UI = {
    'en': dict(
        lang='en', nav='Main navigation', skip='Skip to content', home='Runory home',
        menu='Menu', lang_label='Switch to Chinese', other='中文', other_lang='zh', nav_preview='Engineering preview',
        demo='Explore live demo', demo_short='Try demo', template='Templates',
        links={'product':'Product', 'solutions':'Solutions', 'platform':'Platform', 'pricing':'Pricing', 'resources':'Resources'},
        title='Runory | Field service for AI agents', description='See how an AI agent uses Runory to match equipment and technicians, book a service visit and prepare a customer report for review.',
        headline=('Field service', 'for AI agents.'), intro='Runory gives agents a place to schedule visits and prepare customer reports. Your team can see what the agent checked, what it changed, and what needs your approval.',
        follow='Explore the scenarios', fig_open='View full image', concept='Product design preview · Illustrative service records',
        scenes=(
            ('intake','Customer request · Design preview','Find the right technician.','Northline calls about a transfer pump. The agent matches Pump 01 to its service record, checks who is certified to repair it, then finds two Friday slots that fit the customer’s window.','Runory’s agent activity shows the matched pump PT-204, two qualified technicians, their availability and two appointment options.'),
            ('booking','Appointment','Book the time the customer chose.','Northline picks 11:30. The agent rechecks David Park’s calendar, books the visit and links it to work order WO-1042. The dispatcher can open the booking and see the customer’s confirmation.','Dispatch calendar with the confirmed 11:30 AM to 1:30 PM visit for David Park, alongside the customer confirmation, availability check and work order.'),
            ('handoff','Customer handoff','Turn field notes into a report.','David replaces the seal and tests the pump. The agent reads his submitted field record, checks the equipment and work order, then drafts Northline’s report for the owner to approve.','David Park’s field record, the agent’s three logged actions and a draft customer report awaiting owner approval.'),
            ('rules','Owner in Claude','See what a rule change would do.','The owner asks Claude to move warranty follow-ups from 30 to 14 days before expiry. The agent reads the Runory rule and previews the impact. Two dates would move. One task already under way would stay put. The owner decides whether to apply the change.','The owner’s instruction in Claude and the Runory rule preview showing two proposed date changes and one ongoing task preserved.'),
        ),
        closing='Try the self-hosted preview.', release='Evaluate field service and sales quotes with sample data in a private environment. The engineering preview runs on one Linux amd64 host with Docker Compose.',
        release_cta='View the release', guide='Agent installation guide',
        footer='Footer navigation', docs='Documentation', agent='Agent interface', security='Security', opensource='Open source', footer_home='Home',
        viewer='Full interface', close='Close', zoom='Zoom in', unzoom='Fit image', original='Open original image',
    ),
    'zh': dict(
        lang='zh-CN', nav='主导航', skip='跳到正文', home='Runory 首页',
        menu='菜单', lang_label='切换到英文', other='EN', other_lang='en', nav_preview='工程预览版',
        demo='体验 Demo', template='服务模板',
        links={'product':'产品', 'solutions':'解决方案', 'platform':'平台', 'pricing':'价格', 'resources':'资源'},
        title='Runory｜给 AI Agent 用的现场服务工作台', description='看看 AI Agent 如何通过 Runory 核对设备、人员资质和排班，预约上门维修，并整理客户报告供负责人审核。',
        headline=('给 AI Agent 用的', '现场服务工作台。'), intro='Agent 在 Runory 里排上门时间、整理客户报告。团队随时可以打开界面，看它查了哪些资料、安排了什么，以及哪一步需要自己确认。',
        follow='查看业务场景', fig_open='查看完整界面', concept='产品设计预览 · 业务记录均为示例',
        scenes=(
            ('intake','客户来电 · 设计预览','为这台泵找到合适的维修人员。','Northline 来电报修输送泵。Agent 找到 01 号泵的设备档案，核对技术员的维修资质，再查两人的日历，为客户找出周五可选的两个时段。','Runory 的操作记录显示设备 PT-204、两位符合资质的技术员，以及两人可上门的时间。'),
            ('booking','确认预约','把客户选的时间排进日历。','客户选了 11:30。Agent 再查一次 David Park 的日历，约好上门时间，并关联工单 WO-1042。调度员打开预约，就能看到客户的确认记录。','调度日历中已确认 David Park 的 11:30 至 13:30 上门预约，右侧展示客户确认、日历复核及关联工单。'),
            ('handoff','完工交接','把现场记录写成客户报告。','David 换好密封件，试机后提交现场记录。Agent 核对设备和工单，为 Northline 起草维修报告，交给负责人审核。','David Park 提交的现场记录、Agent 的三项操作，以及等待负责人审核的客户报告草稿。'),
            ('rules','负责人在 Claude 中','先看改规则会影响哪些任务。','负责人在 Claude 里提出，把保修到期提醒从提前 30 天改为 14 天。Agent 读取 Runory 里的规则，列出影响范围。两项提醒将改期，一项进行中的任务照旧。负责人看到结果，再决定是否应用。','左侧是负责人在 Claude 里提出的要求和 Agent 的查询记录，右侧是 Runory 中两项拟改期、一项进行中任务保留的预览。'),
        ),
        closing='试用自托管预览版。', release='在私有环境里用模拟数据试用现场服务和销售报价。工程预览版通过 Docker Compose 运行在单台 Linux amd64 主机上。',
        release_cta='查看预览版本', guide='Agent 安装指南',
        footer='页脚导航', docs='文档', agent='Agent 接口', security='安全', opensource='开源', footer_home='首页',
        viewer='完整界面', close='关闭', zoom='放大', unzoom='适应屏幕', original='打开原图',
    ),
}

PRODUCTION_META = {
    "en": {
        "locale": "en_US",
        "keywords": "field service management,repair work order template,technician scheduling,AI agents,MCP",
        "social_alt": "Runory quote and work order screens with synthetic data",
        "description": "Runory helps field service teams manage repair work orders, on-site visits and sales quotes. Authorized agents can use MCP tools to work with service records.",
        "features": ["Repair work orders", "Visit scheduling", "Sales quotes", "Agent interface via MCP"],
    },
    "zh": {
        "locale": "zh_CN",
        "keywords": "现场服务管理,维修工单模板,技师排班,AI 智能体,MCP",
        "social_alt": "Runory 报价与工单交接界面，使用模拟数据",
        "description": "Runory 帮助现场服务团队管理维修工单、上门预约和销售报价。获授权的智能体可以通过 MCP 工具操作服务记录。",
        "features": ["维修工单", "上门预约", "销售报价", "MCP 智能体接口"],
    },
}


def social_tags(lang, u):
    metadata = PRODUCTION_META[lang]
    domain = "https://getrunory.com"
    image_url = domain + "/marketing/runory-social.png"
    meta = [("name", "keywords", metadata["keywords"]), ("name", "robots", "index, follow"),
            ("name", "googlebot", "index, follow, max-video-preview:-1, max-image-preview:large, max-snippet:-1"),
            ("property", "og:title", u["title"]), ("property", "og:description", u["description"]),
            ("property", "og:url", f"{domain}/{lang}/"), ("property", "og:site_name", "Runory"),
            ("property", "og:locale", metadata["locale"]), ("property", "og:image", image_url),
            ("property", "og:image:width", "1200"), ("property", "og:image:height", "630"),
            ("property", "og:image:alt", metadata["social_alt"]), ("property", "og:type", "website"),
            ("property", "og:locale:alternate", PRODUCTION_META[u["other_lang"]]["locale"]),
            ("name", "twitter:card", "summary_large_image"), ("name", "twitter:title", u["title"]),
            ("name", "twitter:description", u["description"]), ("name", "twitter:image", image_url),
            ("name", "twitter:image:alt", metadata["social_alt"])]
    tags = [f'<meta {key}="{field}" content="{escape(value)}">' for key, field, value in meta]
    organization = {"@type": "Organization", "@id": domain + "/#organization",
                    "name": "Runory", "url": domain, "sameAs": [REPO]}
    software = {"@type": "SoftwareApplication", "@id": domain + "/#software",
                "name": "Runory", "applicationCategory": "BusinessApplication",
                "operatingSystem": "Web", "url": domain, "description": metadata["description"],
                "featureList": metadata["features"], "publisher": {"@id": organization["@id"]}}
    graph = json.dumps({"@context": "https://schema.org", "@graph": [organization, software]},
                       ensure_ascii=False, separators=(",", ":"))
    tags.append(f'<script type="application/ld+json">{graph}</script>')
    return "\n".join(tags)


def navlinks(lang, items, current=""):
    def marker(slug):
        if current == slug:
            return ' aria-current="page"'
        if current.startswith(slug + "/") or (slug == "resources" and (current == "templates" or current.startswith(("templates/", "guides/")))):
            return ' aria-current="location"'
        return ""
    return ''.join(f'<a href="/{lang}/{slug}/"{marker(slug)}>{escape(label)}</a>' for slug, label in items)


def brand(lang, u):
    return f'<a class="brand" href="/{lang}/" aria-label="{u["home"]}"><span class="brand-mark" aria-hidden="true">R</span><span>Runory</span></a>'

GALLERY = {
    'zh': dict(label='产品设计预览', tabs='选择业务场景', tab_names=('来电报修','确认预约','完工交接','调整规则'),
               prev='上一幅', next='下一幅', slide='幻灯片', region='轮播', count='共', records='示例业务记录'),
    'en': dict(label='Product design preview', tabs='Choose a service scenario', tab_names=('Intake','Booking','Handoff','Rules'),
               prev='Previous scene', next='Next scene', slide='slide', region='carousel', count='of', records='Illustrative service records'),
}


def gallery(lang, u):
    g = GALLERY[lang]
    names = g['tab_names']
    selectors = []
    slides = []
    for index, (scene, name) in enumerate(zip(u['scenes'], names), start=1):
        slug, _, heading, body, alt = map(escape, scene)
        current = ' aria-current="true"' if index == 1 else ''
        selectors.append(f'<a href="#{slug}" class="scene-tab" data-select="{slug}" aria-controls="{slug}"{current}>{name}</a>')
        (w, h), (mw, mh) = FIGURES[slug]
        priority = 'loading="eager" fetchpriority="high" decoding="sync"' if index == 1 else 'loading="lazy" decoding="async"'
        image = f'{STATIC}/{slug}.webp'
        view_attributes = f'href="{image}" data-view data-title="{heading}" data-alt="{alt}"'
        slides.append(f'''<section class="chapter slide {slug}" id="{slug}" role="group" aria-roledescription="{g['slide']}" aria-label="{index} / {len(names)} · {name}" data-name="{name}">
    <div class="scene-copy"><h2 id="{slug}-title">{heading}</h2><p class="chapter-description">{body}</p>
      <a class="open-image" {view_attributes}><span class="expand-icon" aria-hidden="true"></span>{u['fig_open']}</a></div>
    <figure><a class="image-link mat" {view_attributes} aria-label="{u['fig_open']} · {heading}"><picture>
      <source media="(max-width: 700px)" srcset="{STATIC}/{slug}-mobile.webp" width="{mw}" height="{mh}">
      <img src="{image}" width="{w}" height="{h}" alt="{alt}" {priority}>
    </picture></a></figure>
  </section>''')
    return f'''<section class="gallery wrap" id="showcase" aria-label="{g['label']}" aria-roledescription="{g['region']}">
  <nav class="scene-selector" aria-label="{g['tabs']}">{''.join(selectors)}</nav>
  <div class="scene-controls" hidden>
    <span class="scene-count" aria-hidden="true"><span data-count>01</span><span class="count-divider">/</span>04</span>
    <button type="button" class="step prev" data-step="-1" aria-label="{g['prev']}" aria-controls="scene-track" aria-disabled="true"><span class="step-icon" aria-hidden="true"></span></button>
    <button type="button" class="step next" data-step="1" aria-label="{g['next']}" aria-controls="scene-track"><span class="step-icon" aria-hidden="true"></span></button>
  </div>
  <div class="scene-track" id="scene-track" tabindex="0" aria-label="{g['tabs']}">{''.join(slides)}</div>
  <p class="gallery-note">{u['concept']}</p><span class="sr-only" data-scene-status aria-live="polite" aria-atomic="true"></span>
</section>'''


def header(lang, suffix=""):
    u = UI[lang]
    other = u['other_lang']
    route = suffix.strip("/")
    alternate = f"/{other}/{route}/" if route else f"/{other}/"
    nav = navlinks(lang, u["links"].items(), route)
    demo = u["demo"]
    if "demo_short" in u:
        demo = f'<span class="demo-label">{demo}</span><span class="demo-short">{u["demo_short"]}</span>'
    action = f'<a class="button top-demo" href="/{lang}/demo/">{demo}</a>'
    return f'''<header class="site-header"><div class="wrap header-inner">
{brand(lang,u)}<nav class="desktop-nav" aria-label="{u['nav']}">{nav}</nav>
<div class="header-actions"><a class="language" href="{alternate}" hreflang="{UI[other]['lang']}" aria-label="{u['lang_label']} · {u['other']}"><span lang="{UI[other]['lang']}">{u['other']}</span></a>{action}
<details class="mobile-nav"><summary><span class="menu-label">{u['menu']}</span><span class="menu-lines" aria-hidden="true"></span></summary><nav aria-label="{u['nav']}">{nav}</nav></details></div>
</div></header>'''


def footer(lang):
    u = UI[lang]
    footerlinks = navlinks(lang, (
        ('product', u['links']['product']), ('templates', u['template']),
        ('agent', u['agent']), ('docs', u['docs']), ('security', u['security']), ('open-source', u['opensource']),
    ))
    privacy = "Analytics settings" if lang == "en" else "统计设置"
    return f'''<footer><div class="wrap footer-inner">{brand(lang,u)}<nav aria-label="{u['footer']}">{footerlinks}<a href="{REPO}">GitHub <span class="external-icon" aria-hidden="true"></span></a>
<button type="button" data-runory-privacy hidden>{privacy}</button></nav></div></footer>'''


def render(lang):
    u = UI[lang]
    showcase = gallery(lang, u)
    return f'''<!doctype html>
<html lang="{u['lang']}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{u['title']}</title><meta name="description" content="{escape(u['description'])}"><meta name="theme-color" content="#f7f6f1">
<link rel="canonical" href="https://getrunory.com/{lang}/"><link rel="alternate" hreflang="en" href="https://getrunory.com/en/"><link rel="alternate" hreflang="zh-CN" href="https://getrunory.com/zh/"><link rel="alternate" hreflang="x-default" href="https://getrunory.com/en/">
{social_tags(lang, u)}
<link rel="stylesheet" href="{STATIC}/home.css"><script defer src="{STATIC}/home.js"></script></head>
<body><a class="skip" href="#main">{u['skip']}</a>
{header(lang)}
<main id="main">
<section class="hero wrap"><h1><span>{u['headline'][0]}</span><span>{u['headline'][1]}</span></h1><div class="hero-aside"><p>{u['intro']}</p><div class="hero-links"><a class="text-action" href="#showcase">{u['follow']} <span aria-hidden="true">↓</span></a><a class="text-action" href="{PREVIEW}">{u['nav_preview']} <span class="external-icon" aria-hidden="true"></span></a></div></div></section>
{showcase}
{render_explore(lang)}
<section class="closing wrap"><div><h2>{u['closing']}</h2><p>{u['release']}</p></div><div class="closing-actions"><a class="button" href="{PREVIEW}">{u['release_cta']} <span class="external-icon" aria-hidden="true"></span></a><a href="{INSTALL}">{u['guide']} <span class="external-icon" aria-hidden="true"></span></a></div></section></main>
{footer(lang)}
<dialog id="image-viewer" aria-labelledby="viewer-title" data-zoom="{u['zoom']}" data-fit="{u['unzoom']}"><div class="viewer-shell"><div class="viewer-bar"><h2 id="viewer-title">{u['viewer']}</h2><div><button type="button" id="viewer-zoom" aria-pressed="false">{u['zoom']}</button><button type="button" id="viewer-close" autofocus>{u['close']} <span aria-hidden="true">×</span></button></div></div><div class="viewer-scroll" tabindex="0"><img id="viewer-image" alt=""></div></div></dialog>
</body></html>
'''
