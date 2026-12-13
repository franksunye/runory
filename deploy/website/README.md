# Runory public website

This directory owns the bilingual marketing site served by the existing Cloudflare Worker `getrunory-website` on `getrunory.com`. Changes to the English or Chinese homepages belong in `homepage.py` and `explore.py`. Edit the carousel styles, behavior and responsive image files in `static/`.

## Demo entry

All public pages link directly to the read-only Acme workspace at `/en/demo/` or `/zh/demo/`. Both the authenticated Demo and the offline visitor entry use the Cloud navigation shell, demo banner, locale provider, styles and complete Planning, Dashboard, dynamic object list and detail pages. Keep page markup and behavior in `apps/cloud`. The guest entry supplies a limited set of visible modules and local adapters for routing, permissions, queries and synthetic data. It has no map coordinates or live integrations. No second page implementation or guest-specific representation of a product feature belongs here.

List navigation uses URL fragments. Reset or 30 minutes of inactivity returns the visitor to Planning. No guest accounts, server calls, outbound actions or credentials are needed. The browser policy blocks connections to APIs. The optional `/demo/tour/` under each language simulates a single repair on the page and remains readable without JavaScript. Both experiences stay out of the sitemap and discovery file.

Keep the internal [role selector](../../docs/operations/demo-environment.md) protected and separate. Do not link public visitors to it, embed an authenticated URL or proxy its sessions.

After editing the adapters or any shared Cloud input listed in viewer/release.json, run these commands from the repository root with Node 24 and dependencies installed via `pnpm install --frozen-lockfile`.

```sh
pnpm exec tsc -p deploy/website/viewer/tsconfig.json
node deploy/website/viewer/bundle.mjs
python3 -B deploy/website/build.py
python3 -B deploy/website/viewer/test_viewer.py
```

The optional last step uses Python Playwright and its Chromium browser, or an executable supplied via `CHROMIUM`. Commit the source, release.json and both compressed assets together. The offline CI build checks the digests of the actual imported product sources, shared styles and viewer files. A stale asset or source blocks the release until regenerated. In an isolated website-only checkout, Worker builds check the local adapter sources and asset integrity. The shared product code and the public artifacts must ship in the same PR.

## Repair workflow pages

Edit the English and Chinese solution and template in `repair_copy.py` and the setup guide in `repair_guide.py`. The renderer in `repairs.py` adds all six pages to the static export, sitemap, redirects and `llms.txt`. The homepage links live in `explore.py`. Keep the prompts usable without JavaScript.

Run the normal build to check language alternates, homepage links, redirects, unique descriptions, structured data and both role-specific prompts. After a production build, verify the deployed Worker revision and check both locales on [getrunory.com](https://getrunory.com/en/).

## Build and publish

From this directory, run `python3 build.py` with Python 3.9+. The build creates `dist/`, validates localized sitemap routes, canonical URLs, internal links, image references and the four carousel panels, and keeps the existing subpages and routing rules in the export. It runs offline with the Python standard library.

Cloudflare Workers Builds project settings:

| Setting | Value |
| --- | --- |
| Worker | `getrunory-website` |
| Repository and production branch | `franksunye/runory`, `main` |
| Root directory | `deploy/website` |
| Included build watch paths (repository-relative) | `deploy/website/*` |
| Build command | `python3 build.py` |
| Deploy command | `npx --yes wrangler@4.168.0 deploy` |
| Build variable | `SKIP_DEPENDENCY_INSTALL=true` |

Use the existing Worker and domain when connecting Git. Cloudflare runs the build checks before uploading the static release. Keep `dist/` out of Git. To preview locally after building, use `npx --yes wrangler@4.168.0 dev --local`. For rollback, activate the previous Worker version and revert the corresponding website change on `main` before the next automatic deploy.

## Existing public subpages

The original public site was built from the Runory app’s public routes and deployed with Wrangler. Its reviewed source revision was `61721a037e71b43f62da1110a45cf359db16e3d4`, based on public main commit `0952d4938ef11c86520d3c0231cb633972fc96f0`. The complete production static export from that release, including its Next.js assets, headers and redirects, is stored in `legacy/site.zip`. Only public assets are unpacked. Changes to the homepage run independently of the product app.

The original recipe remains in [legacy/](legacy/README.md) for provenance. The website now renders each inherited route statically via `site_pages.py`. Edit `discovery_pages.py` for navigation hubs, `trust_pages.py` for release and commercial scope, and `editorial_pages.py` for industry and resource articles. The build rejects missing routes and strips obsolete Next.js bundles and Flight payloads. The templates shortcut redirects to the only published repair example until a collection is warranted.
