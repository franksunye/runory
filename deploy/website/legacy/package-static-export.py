from collections import Counter
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit
import json
import re
import shutil
import sys
from xml.etree import ElementTree as ET

OUT = Path(sys.argv[1]).resolve()
DEST = Path(sys.argv[2]).resolve()
ORIGIN = "https://getrunory.com"
RELEASE = "https://github.com/franksunye/runory/releases/tag/self-host-preview-4263776cac8451c0bda3488a8d87406c6d120ab7"
SOURCE = sys.argv[3]
SECTIONS = {"agent", "docs", "open-source", "packs", "platform", "pricing", "product", "resources", "security", "solutions", "voice"}
LOCALES = {"en": "en", "zh": "zh-CN"}
ROOT_FILES = {"index.html", "index.txt", "404.html", "404/index.html", "404/index.txt", "llms.txt", "robots.txt", "sitemap.xml"}
MARKETING_ASSETS = {"marketing/runory-quote-work-order.webp", "marketing/runory-social.png"}
STATIC_FILES = {".css", ".js", ".woff", ".woff2", ".svg", ".png", ".jpg", ".webp", ".ico"}
DENIED = r"/(?:en/|zh/)?(?:pilot|access|trial|trials|login|signin|auth|api|admin|dashboard|workspace|workspaces|w|m|onboarding|sw\.js|manifest\.json)(?:/|$)"

def check(condition, reason):
    if not condition:
        raise SystemExit(reason)

check(not DEST.exists(), "Use a new staging directory")
check((OUT / "index.html").is_file(), "Missing static export")
DEST.mkdir(parents=True)
public = DEST / "public"
shutil.copytree(OUT, public)
pages = {}
paths = set()
for file in sorted(public.rglob("*")):
    check(not file.is_symlink(), f"Unexpected symlink {file}")
    if file.is_dir():
        continue
    relative = file.relative_to(public).as_posix()
    parts = relative.split("/")
    paths.add(relative)
    in_locale = parts[0] in LOCALES and (len(parts) == 2 or parts[1] in SECTIONS)
    check(relative in ROOT_FILES or relative in MARKETING_ASSETS or (in_locale and file.name in {"index.html", "index.txt"})
          or (relative.startswith("_next/static/") and file.suffix in STATIC_FILES), f"Unapproved static file {relative}")
    data = file.read_bytes()
    for excluded in (b"runory.vercel.app", b"getrunory.app", b"wo-acme-hvac-urgent", b"guided_audit_001", b"repair-owner-a-1125"):
        check(excluded not in data, f"Excluded origin or fixture in {relative}")
    if in_locale and file.name == "index.html":
        pages["/" + "/".join(parts[:-1]) + "/"] = file
check(MARKETING_ASSETS <= paths, "Missing marketing screenshot or social image")
check(len(pages) >= 50, "Bilingual marketing export is incomplete")
check(all("/" + ("zh" if url.startswith("/en/") else "en") + url[3:] in pages for url in pages), "Locale mismatch")


def normalize_router_metadata(data, route, quoted=False):
    def encode(text):
        return text.replace('"', '\\"') if quoted else text
    for label in ('"rel":"canonical","href":', '"property":"og:url","content":'):
        prefix = encode(label + '"')
        ending = encode('"')
        data, count = re.subn(re.escape(prefix) + r'https?://[^"\\]+' + re.escape(ending),
                              lambda _: prefix + ORIGIN + route + ending, data, count=1)
        check(count == 1, f"Missing router metadata field {label} on {route}")
    return data

# Exported HTML metadata is normalized after prerendering because older marketing
# pages inherit a common base canonical or an unprefixed canonical from Cloud.
for route, file in pages.items():
    loc = route.split("/")[1]
    twin = "/zh" + route[3:] if loc == "en" else "/en" + route[3:]
    english = route if loc == "en" else twin
    chinese = route if loc == "zh" else twin
    body = file.read_text()
    body = re.sub(r'<html lang="[^"]+">', f'<html lang="{LOCALES[loc]}">', body, count=1)
    body, count = re.subn(r'<link rel="canonical" href="[^"]+"\s*/>', f'<link rel="canonical" href="{ORIGIN}{route}"/>', body, count=1)
    check(count == 1, f"Missing canonical {route}")
    body = re.sub(r'<meta property="og:url" content="[^"]+"\s*/>', f'<meta property="og:url" content="{ORIGIN}{route}"/>', body, count=1)
    alternates = "".join(f'<link rel="alternate" hrefLang="{lang}" href="{ORIGIN}{path}"/>' for lang, path in
                         [("en", english), ("zh-CN", chinese), ("x-default", english)])
    if not re.search(r'<link rel="alternate" hrefLang="x-default"', body, flags=re.I):
        body = body.replace("</head>", alternates + "</head>", 1)
    file.write_text(normalize_router_metadata(body, route, quoted=True))
    payload = file.with_suffix(".txt")
    payload.write_text(normalize_router_metadata(payload.read_text(), route))

sitemap = ET.Element("urlset", {"xmlns": "http://www.sitemaps.org/schemas/sitemap/0.9"})
for url in sorted(pages):
    node = ET.SubElement(sitemap, "url")
    ET.SubElement(node, "loc").text = ORIGIN + url
ET.ElementTree(sitemap).write(public / "sitemap.xml", encoding="utf-8", xml_declaration=True)

class PageLinks(HTMLParser):
    def __init__(self):
        super().__init__()
        self.visited = set()
        self.ids = set()
        self.forms = 0
    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "a" and fields.get("href"):
            self.visited.add(fields["href"])
        if fields.get("id"):
            self.ids.add(fields["id"])
        self.forms += int(tag == "form")

legacy = {url[3:]: url for url in pages if url.startswith("/en/") and url != "/en/"}
reports = Counter()
for url, file in pages.items():
    parsed = PageLinks()
    parsed.feed(file.read_text())
    check(not parsed.forms, f"Unexpected form at {url}")
    check(RELEASE in parsed.visited, f"Engineering release missing at {url}")
    for href in parsed.visited:
        target = urlsplit(href)
        if target.netloc and target.netloc != "getrunory.com":
            check(target.scheme == "https", f"Unexpected external scheme in {href}")
            reports["external"] += 1
            continue
        if target.scheme == "mailto":
            check(target.path == "support@visutry.com", f"Unexpected contact {href}")
            reports["mailto"] += 1
            continue
        path = target.path
        if not path:
            check(not target.fragment or target.fragment in parsed.ids, f"Missing section {href} at {url}")
            continue
        check(not re.match(DENIED, path), f"Private link {href} at {url}")
        if not path.startswith("/"):
            raise SystemExit(f"Unexpected relative link {href} at {url}")
        pathname = path.rstrip("/") + "/"
        check(pathname in pages or pathname in legacy or pathname == "/" or path.lstrip("/") in paths,
              f"Unresolved local link {href} at {url}")
        reports["internal"] += 1

headers = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'",
}
routes = [{"src": "^/.*", "headers": headers, "continue": True},
          {"src": "^/$", "has": [{"type": "header", "key": "accept-language", "value": "[zZ][hH].*"}],
           "headers": {"Location": "/zh/", "Vary": "Accept-Language", "Cache-Control": "private, no-store"}, "status": 307},
          {"src": "^/$", "headers": {"Location": "/en/", "Vary": "Accept-Language", "Cache-Control": "private, no-store"}, "status": 307}]
for path, target in sorted(legacy.items()):
    routes.append({"src": "^" + re.escape(path.rstrip("/")) + "/?$", "headers": {"Location": target}, "status": 308})
for path in sorted(pages):
    routes.extend([{"src": "^" + re.escape(path.rstrip("/")) + "$", "headers": {"Location": path}, "status": 308},
                   {"src": "^" + re.escape(path) + "$", "dest": path + "index.html"}])
routes.extend([{"handle": "filesystem"}, {"src": "^/.*", "status": 404, "dest": "/404.html"}])
(DEST / "vercel.json").write_text(json.dumps({
    "$schema": "https://openapi.vercel.sh/vercel.json",
    "framework": None,
    "installCommand": "",
    "buildCommand": "sha256sum -c site.sha256 && mkdir -p public && tar -xzf site.tar.gz -C public",
    "outputDirectory": "public",
    "routes": routes,
}, indent=2) + "\n")
(DEST / "manifest.json").write_text(json.dumps({
    "baseSource": SOURCE,
    "origin": ORIGIN,
    "release": RELEASE,
    "pageCount": len(pages),
    "pagePaths": sorted(pages),
    "verifiedLinks": reports,
    "files": {path: sha256((public / path).read_bytes()).hexdigest() for path in sorted(paths)},
}, indent=2) + "\n")
print(f"{len(pages)} routes, {len(paths)} static files, {dict(reports)}")
