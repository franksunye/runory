"""Add Demo navigation to the archived Next.js pages without editing their bundles."""
from pathlib import Path
import shutil


def add_legacy_demo(site: Path):
    script = "marketing/legacy-demo-v1/legacy-demo.js"
    target = site / script
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(Path(__file__).parent / "static" / target.name, target)
    tag = f'<script defer src="/{script}"></script>'
    for locale in ("en", "zh"):
        for path in (site / locale).rglob("index.html"):
            html = path.read_text(encoding="utf-8")
            if "self.__next_f.push" not in html:
                continue
            if html.count('aria-controls="mobile-marketing-navigation"') != 1 or html.count("</head>") != 1:
                raise ValueError(f"Unexpected legacy navigation in {path}")
            path.write_text(html.replace("</head>", tag + "</head>"), encoding="utf-8")
