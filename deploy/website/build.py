"""Build and check the complete static site for the getrunory-website Worker."""
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
import shutil
import tempfile
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree
from zipfile import ZipFile

from homepage import FIGURES, STATIC, UI, render
from repairs import ORIGIN, write_repairs
from check_repair import verify_repair
from legacy_demo import add_legacy_demo
from demo import write_demo
from check_demo import verify_demo

ROOT = Path(__file__).resolve().parent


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


def verify_site(site):
    redirects = {line.split()[0] for line in (site / "_redirects").read_text().splitlines()
                 if line.strip() and not line.startswith("#")}
    urls = {e.text for e in ElementTree.parse(site / "sitemap.xml").findall(".//{*}loc")}
    if not {f"{ORIGIN}/{locale}/" for locale in UI} <= urls:
        raise ValueError("Sitemap must contain both language homepages")
    for url in sorted(urls):
        parsed = urlsplit(url)
        route = parsed.path
        locale = route.strip("/").split("/")[0]
        if not url.startswith(ORIGIN + "/") or locale not in UI or not route.endswith("/"):
            raise ValueError(f"Invalid localized sitemap URL: {url}")
        for other in UI:
            if ORIGIN + route.replace(f"/{locale}/", f"/{other}/", 1) not in urls:
                raise ValueError(f"Missing {other} counterpart for {url}")
        page = Page()
        page.feed((site / route.lstrip("/") / "index.html").read_text(encoding="utf-8"))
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
    return len(urls)


def main():
    with tempfile.TemporaryDirectory(prefix="website-build-", dir=ROOT) as staging:
        site = Path(staging) / "assets"
        unpack_release(site)
        write_homepages(site)
        write_repairs(site)
        write_demo(site)
        add_legacy_demo(site)
        routes = verify_site(site)
        verify_repair(site)
        verify_demo(site)
        out = ROOT / "dist"
        # Keep the previous known-good output until the full new site passes.
        if out.exists():
            out.rename(Path(staging) / "previous")
        site.rename(out)
    print(f"Built {routes} sitemap pages and two demo tours in {out}.")


if __name__ == "__main__":
    main()
