"""Keep the public Demo entrance separate from the protected role selector."""
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urljoin

from homepage import UI
from repairs import ORIGIN, PATHS


LIVE = "https://demo.getrunory.com/demo"
PRIVATE = re.compile(
    r"\bvercel\.(?:com|app)\b|x-vercel-protection-bypass|_vercel_share|"
    r"[?&](?:token|password|share|access_token)=|"
    r"demo[ _-]?(?:password|token|secret)['\"]?\s*[:=]|https?://[^/\"'\s]+@",
    re.I,
)


class DemoPage(HTMLParser):
    def __init__(self, site, path):
        super().__init__()
        self.url = ORIGIN + path
        self.links = []
        self.language = ""
        self.noindex = False
        self.heading = ""
        self.in_heading = False
        self.feed((site / path.lstrip("/") / "index.html").read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "html":
            self.language = a.get("lang")
        if tag == "a" and a.get("href"):
            self.links.append(urljoin(self.url, a["href"]))
        if tag == "meta" and a.get("name", "").lower() == "robots":
            self.noindex = "noindex" in re.split(r"[,\s]+", a.get("content", "").lower())
        if tag == "h1":
            self.in_heading = True

    def handle_data(self, data):
        if self.in_heading:
            self.heading += data

    def handle_endtag(self, tag):
        if tag == "h1":
            self.in_heading = False


def verify_demo(site: Path):
    entrances = {site / lang / "demo/index.html" for lang in ("en", "zh")}
    discovery = (site / "sitemap.xml", site / "llms.txt")
    # Also inspect archived pages and enhancements without requiring static
    # navigation markup in Next.js exports that hydrate their own header.
    for file in (*discovery, site / "_redirects", *site.rglob("*.html"), *(site / "marketing").rglob("*.js")):
        text = unquote(unescape(file.read_text(encoding="utf-8")))
        if PRIVATE.search(text):
            raise ValueError(f"Unexpected hosting URL or credential in {file}")
        if file in discovery and re.search(r"/demo(?=[/?#<)\s]|$)", text, re.I):
            raise ValueError(f"Demo entrance included in {file}")
        expected = 1 if file in entrances else 0
        if text.lower().count("demo.getrunory.com") != expected:
            raise ValueError(f"Unexpected protected Demo reference in {file}")

    for lang, other in (("en", "zh"), ("zh", "en")):
        page = DemoPage(site, f"/{lang}/demo/")
        if not page.noindex or not page.heading.strip() or page.language != UI[lang]["lang"]:
            raise ValueError(f"Invalid language, heading or robots directive at {page.url}")
        if page.links.count(LIVE) != 1 or f"{ORIGIN}/{other}/demo/" not in page.links:
            raise ValueError(f"Missing protected entry or language switch at {page.url}")
        for path in [f"/{lang}/", *(f"/{lang}/{slug}/" for slug in PATHS.values())]:
            if page.url not in DemoPage(site, path).links:
                raise ValueError(f"Missing localized Demo link at {path}")
