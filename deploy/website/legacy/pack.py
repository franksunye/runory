"""Refresh the checked-in export from an assembled Cloudflare release."""
import argparse
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release", type=Path, help="Cloudflare release containing assets and both checksum manifests")
    args = parser.parse_args()
    release = args.release.resolve()
    assets = release / "assets"
    checked = {}
    for name in ("static-assets.sha256", "deployment-config.sha256"):
        for line in (release / name).read_text().splitlines():
            digest, relative = line.split(maxsplit=1)
            if relative.startswith("assets/"):
                checked[relative.removeprefix("assets/")] = digest
    files = sorted(f for f in assets.rglob("*") if f.is_file())
    observed = {f.relative_to(assets).as_posix(): sha256(f.read_bytes()).hexdigest() for f in files}
    if observed != checked or not {"en/index.html", "zh/index.html", "_headers", "_redirects"} <= checked.keys():
        raise ValueError("The release assets do not match their build manifests")
    target = Path(__file__).resolve().parent
    with NamedTemporaryFile(dir=target, suffix=".zip") as tmp:
        with ZipFile(tmp, "w") as archive:
            for src in files:
                info = ZipInfo(src.relative_to(assets).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = ZIP_DEFLATED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, src.read_bytes(), compresslevel=9)
        tmp.flush()
        content = Path(tmp.name).read_bytes()
        (target / "site.zip").write_bytes(content)
        (target / "site.sha256").write_text(f"{sha256(content).hexdigest()}  site.zip\n")
    print(f"Packed {len(files)} verified release assets.")


if __name__ == "__main__":
    main()
