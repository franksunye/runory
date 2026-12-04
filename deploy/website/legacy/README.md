# Rebuild the inherited Next.js marketing pages

`source.patch` is the original binary-capable public-discovery patch against `0952d4938ef11c86520d3c0231cb633972fc96f0`. It includes the reviewed images, components and localized metadata. The three assembly scripts are the scripts used to create the original static export. The regular website build uses the preserved export in `site.zip` and runs without a Next.js install.

For a change to a legacy subpage, use a disposable worktree. Run the commands from a full repository checkout with Git, Node 24, Corepack, Python 3.12 and GNU tar. The exact rebuilt Next asset names can vary because Next generates a fresh build ID.

```sh
repo=$(git rev-parse --show-toplevel)
recipe="$repo/deploy/website/legacy"
base=0952d4938ef11c86520d3c0231cb633972fc96f0
work=$(mktemp -d)
git -C "$repo" worktree add --detach "$work/source" "$base"
git -C "$work/source" am "$recipe/source.patch"
```

Edit the marketing source in the disposable checkout and commit it there. Preserve the current source against the published base before running the assembly step, which transforms the disposable checkout.

```sh
git -C "$work/source" format-patch --binary --stdout "$base"..HEAD > "$recipe/source.patch"
revision=$(git -C "$work/source" rev-parse HEAD)
receipt="$work/receipt"
python3 "$recipe/assemble-static-export.py" "$work/source" "$receipt" "$revision"
(
  cd "$work/source"
  corepack pnpm install --frozen-lockfile
  cd apps/cloud
  env -i PATH="$PATH" HOME="$HOME" LANG=C.UTF-8 NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_APP_URL=https://getrunory.com node node_modules/next/dist/bin/next build
)
python3 "$recipe/package-static-export.py" "$work/source/apps/cloud/out" "$receipt/candidate" "$revision"
mkdir "$receipt/deploy"
cp "$receipt/candidate/vercel.json" "$receipt/deploy/"
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  -czf "$receipt/deploy/site.tar.gz" -C "$receipt/candidate/public" .
(cd "$receipt/deploy" && sha256sum site.tar.gz > site.sha256)
python3 "$recipe/assemble-cloudflare.py" "$receipt" "$work/cloudflare" "$revision"
python3 "$recipe/pack.py" "$work/cloudflare"
python3 "$repo/deploy/website/build.py"
```

The Vercel file in this intermediate packaging step supplies the original routing and header policies. The checked-in Worker configuration one level up selects the production deployment target.

Review and commit the source patch, `site.zip`, and `site.sha256` together. `pack.py` verifies all source asset hashes before writing the archive. The original baseline can also be repacked directly from a complete reviewed `cloudflare/` directory with both checksum manifests.
