"""Shared page shell for discovery, trust, industry and editorial content."""
from html import escape
from pathlib import Path
import shutil

import discovery_pages
import editorial_pages
import trust_pages
from homepage import STATIC, UI, header, footer
from repairs import metadata, PATHS


def render(lang, slug, page):
    title, description, h1, intro, content = page
    ui = UI[lang]
    parent = slug.split("/")[0]
    section = parent if parent in ui['links'] else {
        'voice': 'product', 'open-source': 'platform', 'packs': 'platform',
        'security': 'platform', 'docs': 'resources', 'agent': 'platform',
    }[parent]
    nav = f'<a href="/{lang}/">{ui["footer_home"]}</a><span aria-hidden="true">/</span>'
    if section != slug:
        nav += f'<a href="/{lang}/{section}/">{ui["links"][section]}</a>'
    else:
        nav += f'<span aria-current="page">{ui["links"][section]}</span>'
    return f'''<!doctype html>
<html lang="{ui['lang']}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
{metadata(lang, slug, dict(title=title, description=description, heading=h1))}
<link rel="stylesheet" href="{STATIC}/home.css">
<link rel="stylesheet" href="{STATIC}/content.css"></head>
<body><a class="skip" href="#main">{ui["skip"]}</a>
{header(lang, slug + '/')}
<main id="main" class="content wrap">
<nav class="trail" aria-label="{'Breadcrumb' if lang=='en' else '页面路径'}">{nav}</nav>
<div class="opening"><h1>{escape(h1)}</h1><p>{escape(intro)}</p></div>
<div class="reading">{content}</div></main>
{footer(lang)}</body></html>'''


def write_content(site):
    shutil.copyfile(Path(__file__).parent / "static/content.css", site / STATIC.lstrip("/") / "content.css")
    for lang in UI:
        pages = {**discovery_pages.pages(lang), **trust_pages.pages(lang),
                 **editorial_pages.pages(lang, site)}
        legacy = {str(index.parent.relative_to(site / lang)) for index in (site / lang).rglob("index.html")}
        if pages.keys() != legacy - {"."}:
            raise ValueError(f"Unaccounted {lang} pages: {pages.keys() ^ (legacy - {'.'})}")
        for slug, page in pages.items():
            (site / lang / slug / "index.html").write_text(render(lang, slug, page), encoding="utf-8")

    # Keep old deep links and static assets. No exported Next.js client, stale
    # Flight payloads or duplicate HTML are needed once every page is native.
    for lang in UI:
        for path in (site / lang).rglob("*.txt"):
            path.unlink()
    (site / "index.txt").unlink(missing_ok=True)
    shutil.rmtree(site / "_next")
    for path in ("index.html", "404/index.html", "404.html"):
        title = "Runory" if path == "index.html" else "Page not found · 找不到页面"
        (site / path).write_text(f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<link rel="stylesheet" href="{STATIC}/home.css"><link rel="stylesheet" href="{STATIC}/content.css"></head>
<body><main class="content wrap"><div class="opening"><h1>{title}</h1>
<div class="action-links"><a href="/en/">Runory in English</a><a href="/zh/" lang="zh-CN">中文官网</a></div></div></main></body></html>''', encoding="utf-8")

    with (site / "_redirects").open("a", encoding="utf-8") as rules:
        for prefix, lang in (("", "en"), ("/en", "en"), ("/zh", "zh")):
            for suffix in ("", "/"):
                # This alias may become a collection as the catalog grows.
                rules.write(f"{prefix}/templates{suffix} /{lang}/{PATHS['template']}/ 302\n")
