"""Public, static repair evaluation pages for the marketing Worker."""

import json
from html import escape
from pathlib import Path
import re
import shutil
from xml.etree import ElementTree as ET

from homepage import INSTALL, REPO, STATIC, UI, header, footer
from repair_copy import COPY
from repair_guide import GUIDE

ORIGIN = "https://getrunory.com"
PATHS = {
    "solution": "solutions/repair-job-management",
    "template": "templates/repair-work-order",
    "guide": "guides/assemble-repair-software-with-ai",
}
EXAMPLES = f"{REPO}/blob/85e09f720a03b1ebeaf546c194db1452099e8067/docs/mcp-skill-usage.md#repair-assembly-examples"
TEMPLATE = f"{REPO}/blob/main/catalog/templates/small-business-field-service/manifest.yaml"
PACK = f"{REPO}/blob/main/catalog/packs/fsm-pack/manifest.yaml"
ASSETS = "/marketing/repairs-v1"


def url(lang, key):
    return f"/{lang}/{PATHS[key]}/"


def pages(lang):
    return {**COPY[lang], "guide": GUIDE[lang]}


def rich(value):
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", escape(value))


def metadata(lang, slug, page):
    actual = f"{ORIGIN}/{lang}/{slug}/"
    title = escape(page["title"])
    desc = escape(page["description"])
    locales = {"en": "en", "zh-CN": "zh", "x-default": "en"}
    alternates = "\n".join(
        f'<link rel="alternate" hreflang="{locale}" href="{ORIGIN}/{code}/{slug}/">'
        for locale, code in locales.items()
    )
    article = slug.startswith("resources/")
    schema = {
        "@context": "https://schema.org", "@type": "WebPage", "url": actual,
        "name": page["title"], "description": page["description"], "inLanguage": UI[lang]["lang"],
        "isPartOf": {"@type": "WebSite", "name": "Runory", "url": ORIGIN + "/"},
    }
    if article:
        org = {"@type": "Organization", "name": "Runory", "url": ORIGIN + "/"}
        schema["mainEntity"] = {
            "@type": "Article", "url": actual, "headline": page["heading"],
            "mainEntityOfPage": actual, "inLanguage": UI[lang]["lang"],
            "description": page["description"], "image": ORIGIN + "/marketing/runory-social.png",
            "author": org, "publisher": org,
        }
    graph = json.dumps(schema, ensure_ascii=False).replace("<", "\\u003c")
    return f"""<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{actual}">
{alternates}
<meta name="robots" content="index, follow, max-image-preview:large">
<meta property="og:title" content="{title}"><meta property="og:description" content="{desc}">
<meta property="og:url" content="{actual}"><meta property="og:type" content="{'article' if article else 'website'}">
<meta property="og:site_name" content="Runory"><meta property="og:image" content="{ORIGIN}/marketing/runory-social.png">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{graph}</script>"""


def sample(lang):
    en = lang == "en"
    rows = (
        ("Customer", "Sample Building"), ("Contact", "Pat"),
        ("Service site", "2 Test Street, Unit 4"), ("Access", "Use side entrance today"),
    ) if en else (
        ("客户", "示例大厦"), ("联系人", "小林"), ("服务地点", "测试路 2 号 4 号房"), ("进门说明", "今天请走侧门"),
    )
    items = "".join(f"<div><dt>{field}</dt><dd>{value}</dd></div>" for field, value in rows)
    return f"""<aside class="sheet">
<div class="sheet-meta"><span>{'Sample work order' if en else '模拟工单'}</span><span>WO–004</span></div>
<h2>{'Kitchen sink leak' if en else '厨房水槽漏水'}</h2><dl>{items}</dl>
<div class="visit"><div><strong>{'March 19, 2030' if en else '2030 年 3 月 19 日'}</strong>
<span>10:00–11:00 UTC</span></div><span class="booked">{'Confirmed' if en else '排期已确认'}</span></div></aside>"""


def demo_links(lang):
    en = lang == "en"
    context = (
        "Acme’s HVAC repair follows the same steps as this plumbing job. Link the site, assign a technician and review the field report."
        if en else
        "修空调和修水管的派工流程相同。先关联服务地点，再指派技师，最后审核现场报告。"
    )
    return f"""<section class="try-repair">
<div><h2>{'Try the workflow with Acme' if en else '体验 Acme 的维修流程'}</h2><p>{context}</p></div>
<div class="try-links"><a href="/{lang}/demo/">{'Explore the schedule' if en else '查看排班'} <span aria-hidden="true">→</span></a>
<small>{'Read-only sample data · No sign-in' if en else '只读示例数据 · 无需登录'}</small>
<a href="/{lang}/demo/tour/">{'Walk through an HVAC repair' if en else '分步体验空调维修'} <span aria-hidden="true">→</span></a></div>
</section>"""


def catalog_sources(lang):
    en = lang == "en"
    scope = (
        "The template sets the workspace labels, navigation and start page for each role. "
        "The Field Service Management Pack supplies the records and permissions for the work. "
        "Check both versions in your release before using the briefs."
        if en else
        "Small Business Field Service 模板定义工作区术语、导航和各角色的起始页，"
        "现场服务业务包提供工单、技师、上门记录等模块和相应的权限。使用指令前，请先核对所安装版本的配置。"
    )
    return f"""<section><h2>{'How the template works' if en else '模板和业务包分别提供什么？'}</h2><div>
<p>{scope}</p>
<div class="actions"><a href="{TEMPLATE}">small-business-field-service@1.0.0 <span class="external-icon" aria-hidden="true"></span></a>
<a href="{PACK}">fsm-pack@1.2.0 <span class="external-icon" aria-hidden="true"></span></a></div>
</div></section>"""


def evaluation(lang, page):
    en = lang == "en"
    cards = []
    for role, (name, brief) in zip(("owner", "dispatcher"), page["briefs"]):
        cards.append(f"""<article id="{role}-brief">
<h3>{escape(name)}</h3><p class="brief">{escape(brief)}</p>
<button type="button" class="button" hidden>{'Copy brief' if en else '复制指令'}</button>
<span role="status"></span></article>""")
    return f"""<section class="prompts" id="evaluation-brief">
<h2>{'Choose a brief for your AI agent' if en else '选择适合你的指令，交给 AI 助手'}</h2>
<p>{'Use a private test workspace. Keep credentials out of the prompt.' if en else '请使用独立测试工作区，切勿在指令中填写密钥。'}</p>
<div>{''.join(cards)}</div></section><script defer src="{ASSETS}/copy.js"></script>"""


def render(lang, key):
    en = lang == "en"
    data = pages(lang)
    page = data[key]
    links = "".join(
        f'<a href="{url(lang, name)}"'+ (' aria-current="page"' if name == key else '') +
        f'>{escape(content["label"])}</a>' for name, content in data.items()
    )
    steps = "".join(
        f'<li><h2>{escape(name)}</h2><p>{rich(body)}</p></li>' for name, body in page["steps"]
    )
    sections = "".join(
        f'<section><h2>{escape(name)}</h2><p>{rich(body)}</p></section>' for name, body in page["sections"]
    )
    primary, caption = {
        "solution": (url(lang, "template"), "View template" if en else "查看维修工单模板"),
        "template": ("#evaluation-brief", "Choose an AI brief" if en else "选择 AI 配置指令"),
        "guide": (url(lang, "template") + "#evaluation-brief", "Get AI briefs" if en else "获取示例指令"),
    }[key]
    secondary = "guide" if key != "guide" else "solution"
    secondary_text = "Repair workflow" if en and key == "guide" else data[secondary]["label"]
    help_text = (
        "The public engineering preview runs on Linux amd64 with Docker Compose and local storage. "
        "These examples describe the source version. Check the tools in your release before starting."
        if en else
        "公开工程预览版使用 Linux amd64、Docker Compose 和本地存储。示例基于源码版本，请先核对所安装版本提供的工具。"
    )
    return f"""<!doctype html>
<html lang="{UI[lang]['lang']}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{metadata(lang, PATHS[key], page)}
<link rel="stylesheet" href="{STATIC}/home.css"><link rel="stylesheet" href="{ASSETS}/repair.css"></head>
<body><a class="skip" href="#main">{UI[lang]['skip']}</a>
{header(lang, PATHS[key] + '/')}
<main id="main" class="repair wrap">
<nav class="related" aria-label="{'Repair workflow' if en else '维修流程'}">{links}</nav>
<div class="lead"><div><h1>{escape(page['heading'])}</h1><p>{rich(page['intro'])}</p>
<div class="actions"><a class="button" href="{primary}">{caption} <span aria-hidden="true">→</span></a>
<a href="{url(lang, secondary)}">{escape(secondary_text)}</a></div></div>
{sample(lang)}</div>
<ol class="steps">{steps}</ol>
{demo_links(lang)}
{evaluation(lang, page) if key == 'template' else ''}
<div class="explanation">{catalog_sources(lang) if key == 'template' else ''}{sections}</div>
<section class="sources"><h2>{'Check your release' if en else '核对可用版本'}</h2><p>{help_text}</p>
<div class="actions"><a class="button" href="{REPO}/releases">{'View releases' if en else '查看发布版本'}</a>
<a href="{INSTALL}">{'Installation guide' if en else '安装指南'}</a>
<a href="{EXAMPLES}">{'MCP examples' if en else 'MCP 示例'}</a></div></section>
</main>{footer(lang)}</body></html>"""


def write_repairs(site):
    source = Path(__file__).resolve().parent / "static"
    assets = site / ASSETS.lstrip("/")
    assets.mkdir(parents=True)
    for name in ("copy.js", "repair.css"):
        shutil.copyfile(source / name, assets / name)

    sitemap = site / "sitemap.xml"
    namespace = "http://www.sitemaps.org/schemas/sitemap/0.9"
    ET.register_namespace("", namespace)
    tree = ET.parse(sitemap)
    redirects = []
    discovery = ["", "## Repair work orders and scheduling", "",
                 "Source examples use stdio MCP. Check the release and tool schemas before applying changes.", ""]
    for key, slug in PATHS.items():
        for lang in UI:
            path = url(lang, key)
            dest = site / path.lstrip("/")
            dest.mkdir(parents=True)
            (dest / "index.html").write_text(render(lang, key), encoding="utf-8")
            entry = ET.SubElement(tree.getroot(), f"{{{namespace}}}url")
            ET.SubElement(entry, f"{{{namespace}}}loc").text = ORIGIN + path
            redirects.append(f"{path[:-1]} {path} 308")
            discovery.append(f"- [{pages(lang)[key]['label']}]({ORIGIN}{path})")
        for source_path in (f"/{slug}", f"/{slug}/"):
            redirects.append(f"{source_path} {url('en', key)} 308")
    discovery.append(f"- [Versioned MCP examples]({EXAMPLES})")
    tree.write(sitemap, encoding="utf-8", xml_declaration=True)
    for name, lines in (("_redirects", redirects), ("llms.txt", discovery)):
        with (site / name).open("a", encoding="utf-8") as out:
            out.write("\n" + "\n".join(lines) + "\n")
