"""Ship the client-only Planning viewer, with the guided tour as a fallback."""
from gzip import decompress
from hashlib import sha256
import json
from pathlib import Path

from homepage import UI
from tour import write_tour

VIEWER = Path(__file__).resolve().parent / "viewer"


def unpack_viewer(site):
    manifest = json.loads((VIEWER / "release.json").read_text())
    # The cloud components are pinned inputs, independent of subsequent app
    # releases. All viewer-local changes must ship with a rebuilt bundle.
    for name, expected in manifest["sources"].items():
        if Path(name).name == name and sha256((VIEWER / name).read_bytes()).hexdigest() != expected:
            raise ValueError(f"Run node viewer/bundle.mjs to include updated {name}")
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>{title}</title><meta name="description" content="{intro}">
<meta name="robots" content="noindex, follow">
<link rel="canonical" href="https://getrunory.com/{lang}/demo/">
<link rel="stylesheet" href="{assets['workspace.css']}">
<script defer src="{assets['workspace.js']}"></script></head>
<body><div id="viewer"><main><h1>{title}</h1><p>{intro}</p>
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
