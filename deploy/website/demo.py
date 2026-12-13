"""Ship the shared product views with a client-only adapter and tour fallback."""
from gzip import decompress
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re

from homepage import UI
from tour import write_tour

VIEWER = Path(__file__).resolve().parent / "viewer"
SHARED_ROOTS = ("apps/cloud/src/", "packages/contracts/src/", "catalog/")
PRODUCT_VIEWS = {
    "app/globals.css",
    "app/w/[workspaceId]/[objectKey]/page.tsx",
    "app/w/[workspaceId]/[objectKey]/[id]/page.tsx",
    "app/w/[workspaceId]/dashboard/page.tsx",
    "app/w/[workspaceId]/planning/page.tsx",
    "app/w/[workspaceId]/planning/AppointmentDetails.tsx",
    "components/DemoBanner.tsx",
    "components/NavigationShell.tsx",
    "components/ObjectListPage.tsx",
    "components/ObjectDetailPage.tsx",
    "i18n/locale-provider.tsx",
    "i18n/messages.ts",
    "app/w/[workspaceId]/planning/CalendarDayGrid.tsx",
    "app/w/[workspaceId]/planning/ResourceSchedule.tsx",
    "app/w/[workspaceId]/planning/PlanningAgenda.tsx",
    "app/w/[workspaceId]/planning/PlanningAppointment.tsx",
    "components/SchemaTable.tsx",
    "components/widgets/WidgetRenderer.tsx",
}


def verify_sources(sources):
    """Reject stale product bundles in every repository build, including CI."""
    repo = VIEWER.parent.parent.parent
    # Workers can receive a standalone copy of deploy/website. A missing file
    # in a full or partial repository must never trigger the standalone path.
    checkout = os.getenv("GITHUB_ACTIONS") == "true" or any(
        (repo / marker).exists() for marker in ("pnpm-workspace.yaml", "apps/cloud", "packages/contracts")
    )
    local = {p.name for p in VIEWER.iterdir() if p.suffix in (".ts", ".tsx", ".css", ".mjs")}
    required = local | {"bundle.mjs", "workspace.tsx", "tsconfig.json"} | {
        "../../../apps/cloud/src/" + path for path in PRODUCT_VIEWS
    }
    missing = required - sources.keys()
    if missing:
        raise ValueError(f"Viewer release is missing inputs: {sorted(missing)}. Run node viewer/bundle.mjs")

    for name, expected in sources.items():
        if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
            raise ValueError(f"Invalid viewer source digest for {name}")
        if name in local or name == "tsconfig.json":
            path = VIEWER / name
        else:
            relative = name.removeprefix("../../../")
            source = PurePosixPath(relative)
            if (relative == name or not relative.startswith(SHARED_ROOTS)
                    or source.as_posix() != relative or ".." in source.parts or "\\" in relative
                    or source.suffix not in (".ts", ".tsx", ".css", ".mjs", ".json", ".yaml", ".yml")):
                raise ValueError(f"Unexpected viewer source path: {name}")
            if not checkout:
                continue
            path = repo / source
        if path.resolve() != path or not path.is_file() or sha256(path.read_bytes()).hexdigest() != expected:
            raise ValueError(f"Run node viewer/bundle.mjs to include updated {name}")


def unpack_viewer(site):
    manifest = json.loads((VIEWER / "release.json").read_text())
    verify_sources(manifest["sources"])
    urls = {}
    for name in ("workspace.js", "workspace.css"):
        data = decompress((VIEWER / (name + ".gz")).read_bytes())
        digest = sha256(data).hexdigest()
        if digest != manifest["assets"][name]:
            raise ValueError(f"Unexpected public demo release asset: {name}")
        path = f"marketing/viewer/{digest[:16]}-{name}"
        (site / path).parent.mkdir(parents=True, exist_ok=True)
        (site / path).write_bytes(data)
        urls[name] = "/" + path
    return urls


def render(lang, assets):
    en = lang == "en"
    title = "Acme Service Co. | Runory demo" if en else "Acme Service Co.｜Runory 演示"
    intro = ("Explore the read-only sample schedule. No sign-in needed." if en
             else "浏览只读排班样例，无需登录。")
    return f'''<!doctype html>
<html lang="{UI[lang]['lang']}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' https://www.googletagmanager.com https://*.google-analytics.com; connect-src https://www.googletagmanager.com https://*.google-analytics.com https://www.google.com; base-uri 'none'; form-action 'none'">
<title>{title}</title><meta name="description" content="{intro}">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="https://getrunory.com/{lang}/demo/">
<link rel="stylesheet" href="{assets['workspace.css']}">
<script defer src="{assets['workspace.js']}"></script></head>
<body data-runory-demo="true"><div id="viewer"><main><h1>{title}</h1><p>{intro}</p>
<p>{"The schedule requires JavaScript. You can also read the walkthrough." if en else "排班需要启用 JavaScript，也可以直接阅读分步演示。"}</p>
<a class="guide" href="/{lang}/demo/tour/">{"Guided tour" if en else "分步演示"} →</a>
<a class="guide" href="/{UI[lang]['other_lang']}/demo/">{UI[lang]['other']}</a>
<a href="/{lang}/">{UI[lang]['home']}</a></main></div></body></html>'''


def write_demo(site):
    write_tour(site)
    assets = unpack_viewer(site)
    with (site / "_redirects").open("a", encoding="utf-8") as rules:
        rules.write("\n/demo /en/demo/ 308\n/demo/ /en/demo/ 308\n")
        for lang in UI:
            directory = site / lang / "demo"
            (directory / "index.html").write_text(render(lang, assets), encoding="utf-8")
            for path in ("demo", "demo/tour"):
                rules.write(f"/{lang}/{path} /{lang}/{path}/ 308\n")
