"""Release checks for the public English and Chinese repair journeys."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import urljoin
from xml.etree import ElementTree

from repair_copy import COPY
from worksheets import FORM, REPORT
from repairs import ORIGIN, PACK, PATHS, TEMPLATE


class RepairPage(HTMLParser):
    def __init__(self, site, path):
        super().__init__()
        self.url = ORIGIN + path
        self.links = set()
        self.alternates = []
        self.ids = []
        self.descriptions = []
        self.headings = {"h1": [], "title": []}
        self.capture = None
        self.article = None
        self.briefs = {}
        self.schemas = []
        self.feed((site / path.lstrip("/") / "index.html").read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if "id" in a:
            self.ids.append(a["id"])
        if tag == "a" and a.get("href"):
            self.links.add(urljoin(self.url, a["href"]))
        if tag == "link" and a.get("rel") == "alternate" and "hreflang" in a:
            self.alternates.append((a["hreflang"], a.get("href")))
        if tag == "meta":
            name, content = a.get("name", "").lower(), a.get("content", "").strip()
            if name == "description":
                self.descriptions.append(content)
            if name in ("robots", "googlebot", "bingbot") and "noindex" in content.lower():
                raise ValueError(f"Indexing disabled at {self.url}")
        if tag in self.headings:
            self.headings[tag].append("")
            self.capture = tag
        if tag == "article":
            self.article = a.get("id")
        if tag == "p" and "brief" in a.get("class", "").split():
            self.capture = tag
            self.briefs[self.article] = ""
        if tag == "script" and a.get("type") == "application/ld+json":
            self.capture = tag

    def handle_data(self, data):
        if self.capture == "script":
            try:
                schema = json.loads(data)
            except json.JSONDecodeError as error:
                raise ValueError(f"Invalid JSON-LD at {self.url}") from error
            if isinstance(schema, dict):
                schema = schema.get("@graph", [schema])
            if not isinstance(schema, list):
                raise ValueError(f"Expected a JSON-LD object or array at {self.url}")
            self.schemas.extend(schema)
        elif self.capture == "p":
            self.briefs[self.article] += data
        elif self.capture:
            self.headings[self.capture][-1] += data

    def handle_endtag(self, tag):
        if tag == self.capture:
            self.capture = None
        if tag == "article":
            self.article = None


def verify_repair(site: Path):
    if not {"solution", "template", "guide", "hub", "report"} <= PATHS.keys():
        raise ValueError("Missing a required repair route")
    urls = [node.text for node in ElementTree.parse(site / "sitemap.xml").findall(".//{*}loc")]
    if len(urls) != len(set(urls)):
        raise ValueError("Duplicate sitemap URL")
    discovery = (site / "llms.txt").read_text(encoding="utf-8")
    redirects = [line.split() for line in (site / "_redirects").read_text().splitlines() if line.strip()]
    homes = {lang: RepairPage(site, f"/{lang}/").links for lang in ("en", "zh")}
    descriptions = set()
    for kind, slug in PATHS.items():
        en, zh = f"/en/{slug}/", f"/zh/{slug}/"
        alternates = {"en": ORIGIN + en, "zh-CN": ORIGIN + zh, "x-default": ORIGIN + en}
        for source, target in ((f"/{slug}", en), (f"/{slug}/", en), (en[:-1], en), (zh[:-1], zh)):
            if [rule for rule in redirects if rule[0] == source] != [[source, target, "308"]]:
                raise ValueError(f"Expected one 308 redirect from {source} to {target}")
        for lang, path, other in (("en", en, zh), ("zh", zh, en)):
            page = RepairPage(site, path)
            if page.url not in urls or not re.search(re.escape(page.url) + r"(?=[\s)>]|$)", discovery):
                raise ValueError(f"Missing sitemap or llms.txt entry for {path}")
            if page.url not in homes[lang] or ORIGIN + other not in page.links:
                raise ValueError(f"Missing homepage link or language switch for {path}")
            if not {f"{ORIGIN}/{lang}/demo/", f"{ORIGIN}/{lang}/demo/tour/"} <= page.links:
                raise ValueError(f"Missing localized schedule or guided repair at {path}")
            if len(page.alternates) != 3 or dict(page.alternates) != alternates:
                raise ValueError(f"Incorrect hreflang links at {path}")
            for tag, values in page.headings.items():
                if len(values) != 1 or not values[0].strip():
                    raise ValueError(f"Expected one nonempty {tag} at {path}")
            desc = " ".join(page.descriptions[0].split()) if len(page.descriptions) == 1 else ""
            if len(desc) < 30 or desc in descriptions or desc == page.headings["title"][0].strip():
                raise ValueError(f"Missing or uninformative description at {path}")
            descriptions.add(desc)
            if not any(isinstance(node, dict) and node.get("url") == page.url for node in page.schemas):
                raise ValueError(f"Missing JSON-LD page URL at {path}")
            if kind in ("template", "report"):
                for marker in ("blank", "worksheet-title", "worksheet-fields"):
                    if page.ids.count(marker) != 1:
                        raise ValueError(f"Missing or duplicate worksheet #{marker} at {path}")
            if kind in ("hub", "template", "report"):
                required = {f"{ORIGIN}/{lang}/{PATHS[name]}/" for name in ("hub", "template", "report") if name != kind}
                if not required <= page.links:
                    raise ValueError(f"Missing related template at {path}")
            if kind == "report" and not {FORM, REPORT} <= page.links:
                raise ValueError(f"Missing service report sources at {path}")
            if kind == "template":
                if not {TEMPLATE, PACK} <= page.links:
                    raise ValueError(f"Missing source manifests at {path}")
                for marker in ("evaluation-brief", "owner-brief", "dispatcher-brief"):
                    if page.ids.count(marker) != 1:
                        raise ValueError(f"Missing or duplicate #{marker} at {path}")
                owner, dispatcher = COPY[lang]["template"]["briefs"]
                expected = {"owner-brief": owner[1], "dispatcher-brief": dispatcher[1]}
                if page.briefs != expected or not all(expected.values()) or owner[1] == dispatcher[1]:
                    raise ValueError(f"Missing or incorrect prompts at {path}")
