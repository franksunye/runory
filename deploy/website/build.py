"""Build and check the complete static site for the getrunory-website Worker."""
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import re
import shutil
import tempfile
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

from homepage import FIGURES, INSTALL, PREVIEW, PREVIEW_COMMIT, REPO, STATIC, TAG, UI, render
from repairs import ORIGIN, write_repairs
from check_repair import RepairPage, verify_repair
from site_pages import write_content
from demo import write_demo
from check_demo import verify_demo

ROOT = Path(__file__).resolve().parent


def write_analytics(site):
    """Keep a site-only Worker checkout usable and reject a stale tag in CI."""
    repo = ROOT.parent.parent
    tag = "runory-analytics.js"
    source = repo / "apps/cloud/public" / tag
    release = ROOT / "static" / tag
    if (repo / "apps/cloud").exists() or (repo / "pnpm-workspace.yaml").exists():
        if source.read_bytes() != release.read_bytes():
            raise ValueError(f"Copy {source} to {release} before building the website")
    shutil.copyfile(release, site / tag)
    shutil.copyfile(ROOT / "static/site-events.js", site / "marketing/site-events.js")
    # Both scripts run after parsing. Listen for consent before the tag starts.
    scripts = ('<script defer src="/marketing/site-events.js"></script>'
               '<script defer src="/runory-analytics.js"></script>')
    for lang in UI:
        for page in (site / lang).rglob("index.html"):
            html = page.read_text(encoding="utf-8")
            if html.count("</head>") != 1 or "runory-analytics.js" in html or "site-events.js" in html:
                raise ValueError(f"Expected a single uninstrumented page head at {page}")
            page.write_text(html.replace("</head>", scripts + "</head>"), encoding="utf-8")


def unpack_release(site):
    archive = ROOT / "legacy/site.zip"
    expected = (ROOT / "legacy/site.sha256").read_text().split()[0]
    if sha256(archive.read_bytes()).hexdigest() != expected:
        raise ValueError("The base website archive does not match legacy/site.sha256")
    with ZipFile(archive) as bundle:
        for file in bundle.infolist():
            path = PurePosixPath(file.filename)
            if path.is_absolute() or ".." in path.parts or file.is_dir():
                raise ValueError(f"Unexpected path in release archive: {file.filename}")
            dest = site / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(file) as src, dest.open("xb") as dst:
                shutil.copyfileobj(src, dst)


def write_homepages(site):
    asset_dir = site / STATIC.lstrip("/")
    asset_dir.mkdir(parents=True, exist_ok=True)
    files = ["home.css", "home.js"]
    for slug in FIGURES:
        files.extend((f"{slug}.webp", f"{slug}-mobile.webp"))
    for name in files:
        shutil.copyfile(ROOT / "static" / name, asset_dir / name)
    fallback = []
    for locale in UI:
        (site / locale / "index.html").write_text(render(locale), encoding="utf-8")
        # Exported Next.js subpages request Flight on client-side navigation.
        # Redirect the old home payload to the new standalone HTML document.
        for old in (f"{locale}/index.txt", f"{locale}.txt"):
            (site / old).unlink(missing_ok=True)
            fallback.append(f"/{old} /{locale}/ 302\n")
    redirects = site / "_redirects"
    redirects.write_bytes("".join(fallback).encode() + redirects.read_bytes())


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.references = set()
        self.language = ""
        self.canonical = ""
        self.slides = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "html":
            self.language = attrs.get("lang", "")
        if tag == "link" and attrs.get("rel") == "canonical":
            self.canonical = attrs.get("href", "")
        if tag == "a" and "data-select" in attrs:
            self.slides.append(attrs["data-select"])
        for attribute in ("src", "href"):
            if attrs.get(attribute):
                self.references.add(attrs[attribute])
        for entry in attrs.get("srcset", "").split(","):
            if entry.strip():
                self.references.add(entry.split()[0])


def verify_preview_links(links, source, *, entry=False):
    """The archive, guide and repair examples belong to one published release."""
    if entry and not {PREVIEW, INSTALL} <= links:
        raise ValueError(f"Missing matching engineering preview and guide at {source}")
    sources = (f"{REPO}/blob/{PREVIEW_COMMIT}/", f"{REPO}/blob/{TAG}/")
    for link in links:
        path = urlsplit(link).path
        if "self-host-preview-" in path and TAG not in path.split("/"):
            raise ValueError(f"Mismatched self-hosted release at {source}: {link}")
        if path.endswith("/AGENT-INSTALL.md") and link != INSTALL:
            raise ValueError(f"Use the bundled guide at {source}: {link}")
        if path.endswith(("/packs/fsm-pack/manifest.yaml", "/packs/sales-quote-pack/manifest.yaml",
                          "/templates/small-business-field-service/manifest.yaml")):
            if not any(link.startswith(prefix + "catalog/") for prefix in sources):
                raise ValueError(f"Mismatched preview manifest at {source}: {link}")
        if link.endswith("#repair-assembly-examples") and not link.startswith(sources):
            raise ValueError(f"Mismatched MCP examples at {source}: {link}")


def verify_site(site):
    if not re.fullmatch(r"[0-9a-f]{40}", PREVIEW_COMMIT):
        raise ValueError("Pin the full source commit of a published self-hosted preview")
    discovery = (site / "llms.txt").read_text(encoding="utf-8")
    verify_preview_links(set(re.findall(r"\]\(([^)]+)\)", discovery)), "llms.txt", entry=True)
    redirects = {line.split()[0] for line in (site / "_redirects").read_text().splitlines()
                 if line.strip() and not line.startswith("#")}
    urls = {e.text for e in ElementTree.parse(site / "sitemap.xml").findall(".//{*}loc")}
    if not {f"{ORIGIN}/{locale}/" for locale in UI} <= urls:
        raise ValueError("Sitemap must contain both language homepages")
    seen = {"title": set(), "description": set()}
    incoming = set()
    for url in sorted(urls):
        parsed = urlsplit(url)
        route = parsed.path
        locale = route.strip("/").split("/")[0]
        if not url.startswith(ORIGIN + "/") or locale not in UI or not route.endswith("/"):
            raise ValueError(f"Invalid localized sitemap URL: {url}")
        for other in UI:
            if ORIGIN + route.replace(f"/{locale}/", f"/{other}/", 1) not in urls:
                raise ValueError(f"Missing {other} counterpart for {url}")
        content = RepairPage(site, route)
        for name, values in (("title", content.headings["title"]), ("description", content.descriptions)):
            if len(values) != 1 or not values[0] or values[0] in seen[name]:
                raise ValueError(f"Missing or duplicate {name} at {url}")
            seen[name].add(values[0])
        if len(content.headings["h1"]) != 1 or not content.headings["h1"][0].strip():
            raise ValueError(f"Expected a single heading at {url}")
        expected = {key: ORIGIN + route.replace(f"/{locale}/", f"/{lang}/", 1)
                    for key, lang in (("en", "en"), ("zh-CN", "zh"), ("x-default", "en"))}
        if len(content.alternates) != 3 or dict(content.alternates) != expected:
            raise ValueError(f"Invalid language alternates at {url}")
        incoming.update(link for link in content.links if link != url and link.startswith(f"{ORIGIN}/{locale}/"))
        if "/resources/" in route and route.count("/") > 3 and not any(
                node.get("mainEntity", {}).get("@type") == "Article" for node in content.schemas):
            raise ValueError(f"Missing article metadata at {url}")
        page = Page()
        page.feed((site / route.lstrip("/") / "index.html").read_text(encoding="utf-8"))
        verify_preview_links(page.references, url, entry=route in (f"/{locale}/", f"/{locale}/docs/"))
        if page.canonical != url or page.language != UI[locale]["lang"]:
            raise ValueError(f"Incorrect language or canonical at {url}")
        if route == f"/{locale}/" and page.slides != list(FIGURES):
            raise ValueError(f"Missing or misordered home scenes at {url}")
        for ref in page.references:
            target = urlsplit(urljoin(url, ref))
            if target.netloc != parsed.netloc:
                continue
            path = unquote(target.path)
            dest = site / path.lstrip("/")
            if not (dest.is_file() or (dest / "index.html").is_file() or path in redirects):
                raise ValueError(f"Missing local destination {ref} at {url}")
    if urls - incoming:
        raise ValueError(f"Pages without a same-language inbound link: {sorted(urls - incoming)}")
    return len(urls)


def main():
    with tempfile.TemporaryDirectory(prefix="website-build-", dir=ROOT) as staging:
        site = Path(staging) / "assets"
        unpack_release(site)
        write_homepages(site)
        write_content(site)
        write_repairs(site)
        write_demo(site)
        write_analytics(site)
        routes = verify_site(site)
        verify_repair(site)
        verify_demo(site)
        out = ROOT / "dist"
        # Keep the previous known-good output until the full new site passes.
        if out.exists():
            out.rename(Path(staging) / "previous")
        site.rename(out)
    print(f"Built {routes} sitemap pages and two read-only workspaces and two guided tours in {out}.")


if __name__ == "__main__":
    main()
