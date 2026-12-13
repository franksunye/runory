"""Keep the public Demo entrance separate from the protected role selector."""
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urljoin

from homepage import UI
from repairs import ORIGIN, PATHS


PRIVATE = re.compile(
    r"\bvercel\.(?:com|app)\b|x-vercel-protection-bypass|_vercel_share|"
    r"[?&](?:token|password|share|access_token)=|"
    r"demo[ _-]?(?:password|token|secret)['\"]?\s*[:=]|https?://[^/\"'\s]+@",
    re.I,
)

# Keep the viewer disconnected from all workspace APIs. Check the complete
# policy including default restrictions and the exceptions for opt-in GA4.
VIEWER_POLICY = (
    "default-src 'none'; script-src 'self' https://www.googletagmanager.com; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' https://www.googletagmanager.com https://*.google-analytics.com; "
    "connect-src https://www.googletagmanager.com https://*.google-analytics.com https://www.google.com; "
    "base-uri 'none'; form-action 'none'"
)


class DemoPage(HTMLParser):
    def __init__(self, site, path):
        super().__init__()
        self.url = ORIGIN + path
        self.links = []
        self.language = ""
        self.noindex = False
        self.policies = []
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
        if tag == "meta" and a.get("http-equiv", "").lower() == "content-security-policy":
            self.policies.append(a.get("content"))
        if tag == "h1":
            self.in_heading = True

    def handle_data(self, data):
        if self.in_heading:
            self.heading += data

    def handle_endtag(self, tag):
        if tag == "h1":
            self.in_heading = False


def verify_demo(site: Path):
    # Only these two surfaces may hand off to the hosted repair sign-in.
    # Keep the read-only workspace, discovery files and redirects out of scope.
    cloud_entries = {
        site / lang / slug / "index.html": f"https://runory.vercel.app/{lang}/login?starter=repair"
        for lang in UI for slug in (PATHS["template"], "demo/tour")
    }
    discovery = (site / "sitemap.xml", site / "llms.txt")
    for file in (*discovery, site / "_redirects", *site.rglob("*.html"), *site.rglob("*.js")):
        text = unquote(unescape(file.read_text(encoding="utf-8")))
        if file in cloud_entries:
            expected = cloud_entries[file]
            path = "/" + file.parent.relative_to(site).as_posix() + "/"
            if DemoPage(site, path).links.count(expected) != 1:
                raise ValueError(f"Expected one localized Cloud starter link at {path}")
            text = text.replace(f'href="{expected}"', 'href=""', 1)
        if file == site / "runory-analytics.js":
            # The shared consent script also recognizes the public Cloud host.
            text = text.replace('"https://runory.vercel.app"', '""').replace('"runory.vercel.app"', '""')
        elif file == site / "marketing/site-events.js":
            # The click handler compares the public login destination locally.
            text = text.replace('"https://runory.vercel.app"', '""', 1)
        if PRIVATE.search(text) or "demo.getrunory.com" in text.lower() or "vercel" in text.lower():
            raise ValueError(f"Unexpected protected Demo, hosting URL or credential in {file}")
        if file in discovery and re.search(r"/demo(?=[/?#<)\s]|$)", text, re.I):
            raise ValueError(f"Demo entrance included in {file}")

    for lang, other in (("en", "zh"), ("zh", "en")):
        entry = f"/{lang}/demo/"
        for suffix in ("", "tour/"):
            page = DemoPage(site, entry + suffix)
            if not suffix and page.policies != [VIEWER_POLICY]:
                raise ValueError(f"Invalid read-only workspace policy at {entry}")
            if not page.noindex or not page.heading.strip() or page.language != UI[lang]["lang"]:
                raise ValueError(f"Invalid language, heading or robots directive at {page.url}")
            if f"{ORIGIN}/{other}/demo/{suffix}" not in page.links:
                raise ValueError(f"Missing language switch at {page.url}")
            counterpart = "" if suffix else "tour/"
            if ORIGIN + entry + counterpart not in page.links:
                raise ValueError(f"Missing workspace or tour at {page.url}")
        viewer = (site / lang / "demo/index.html").read_text(encoding="utf-8")
        if "-workspace.js" not in viewer:
            raise ValueError(f"Invalid read-only workspace at {entry}")
        for file in (site / lang).rglob("index.html"):
            path = "/" + str(file.parent.relative_to(site)) + "/"
            if path != entry and ORIGIN + entry not in DemoPage(site, path).links:
                raise ValueError(f"Missing localized Demo link at {path}")
