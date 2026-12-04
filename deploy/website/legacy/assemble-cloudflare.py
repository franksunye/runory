from hashlib import sha256
from pathlib import Path
import json
import sys
import tarfile

candidate = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]).resolve()
assets = out / "assets"
archive = candidate / "deploy/site.tar.gz"
manifest = json.loads((candidate / "candidate/manifest.json").read_text())
if manifest["baseSource"] != sys.argv[3] or manifest["origin"] != "https://getrunory.com":
    raise SystemExit("Unexpected source or canonical origin")
bundle_digest = sha256(archive.read_bytes()).hexdigest()
if bundle_digest != (candidate / "deploy/site.sha256").read_text().split()[0]:
    raise SystemExit("Original deployment candidate digest is incorrect")
assets.mkdir(parents=True)
with tarfile.open(archive) as bundle:
    if any(not (member.isfile() or member.isdir()) for member in bundle.getmembers()):
        raise SystemExit("Archive includes unexpected entry types")
    bundle.extractall(assets, filter="data")
observed = {f.relative_to(assets).as_posix(): sha256(f.read_bytes()).hexdigest() for f in assets.rglob("*") if f.is_file()}
if observed != manifest["files"]:
    raise SystemExit("Extracted file digests do not match the verified candidate")

# Retain the allowlisted legacy public routes and the canonical locale URLs.
# Static Assets redirects do not support Accept-Language predicates.
redirects = ["/ /en/ 307"]
for route in manifest["pagePaths"]:
    redirects.append(f"{route.rstrip('/')} {route} 308")
    if route.startswith("/en/") and route != "/en/":
        legacy = route[len("/en"):]
        redirects.extend([f"{legacy} {route} 308", f"{legacy.rstrip('/')} {route} 308"])
(assets / "_redirects").write_text("\n".join(redirects) + "\n")

source_routes = json.loads((candidate / "deploy/vercel.json").read_text())["routes"]
headers = source_routes[0]["headers"]
(assets / "_headers").write_text("/*\n" + "".join(f"  {name}: {value}\n" for name, value in headers.items()))
(out / "wrangler.jsonc").write_text(json.dumps({
    "name": "getrunory-website-p0-review",
    "compatibility_date": "2026-11-26",
    "workers_dev": True,
    "preview_urls": False,
    "assets": {
        "directory": "./assets",
        "html_handling": "auto-trailing-slash",
        "not_found_handling": "404-page"
    }
}, indent=2) + "\n")
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
(out / "static-assets.sha256").write_text("".join(f"{sha}  assets/{path}\n" for path, sha in sorted(observed.items())))
(out / "deployment-config.sha256").write_text("".join(
    f"{sha256((out / path).read_bytes()).hexdigest()}  {path}\n"
    for path in ("wrangler.jsonc", "assets/_headers", "assets/_redirects")
))
print(f"Verified {len(observed)} exact source assets, {len(manifest['pagePaths'])} localized pages and {len(redirects)} explicit redirects.")
