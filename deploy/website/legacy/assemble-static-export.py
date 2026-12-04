from pathlib import Path
import json
import re
import shutil
import subprocess
import sys

ROOT = Path(sys.argv[1]).resolve()
RECEIPT = Path(sys.argv[2]).resolve()
SOURCE = sys.argv[3]
DOMAIN = "https://getrunory.com"
CLOUD = ROOT / "apps/cloud"
APP = CLOUD / "src/app"
LOCALE = APP / "[locale]"
PUBLIC_SECTIONS = {
    "agent", "docs", "open-source", "packs", "platform", "pricing",
    "product", "resources", "security", "solutions", "voice",
}
ROOT_PATHS = {"globals.css", "layout.tsx", "not-found.tsx", "page.tsx", "robots.ts", "sitemap.ts", "llms.txt"}
PREVIEW = "https://github.com/franksunye/runory/releases/tag/self-host-preview-4263776cac8451c0bda3488a8d87406c6d120ab7"
INTERNAL_COPY = CLOUD / "src/components/marketing-footer.tsx"

def check(condition, message):
    if not condition:
        raise SystemExit(message)

def git(*args):
    return subprocess.check_output(["git", "-C", str(ROOT), *args], text=True).strip()

check(git("rev-parse", "HEAD") == SOURCE and not git("status", "--porcelain"), "Use a clean checkout of the approved source")
for directory in (ROOT, CLOUD):
    check(not any(p.is_file() and p.name not in {".env.example"} for p in directory.glob(".env*")),
          "Refusing to build with dotenv input")
RECEIPT.mkdir(parents=True, exist_ok=True)

def replace(path, old, new):
    source = path.read_text()
    check(old in source, f"Source changed at {path}")
    path.write_text(source.replace(old, new))

# Allowlist the existing marketing routes before Next resolves any entry points.
# Keep excluded source outside the application and away from the export.
all_routes = RECEIPT / "excluded-source"
all_routes.mkdir()
shutil.move(APP, all_routes / "app")
shutil.move(CLOUD / "public", all_routes / "public")
shutil.move(CLOUD / "src/middleware.ts", all_routes / "middleware.ts")
APP.mkdir()
LOCALE.mkdir()
(CLOUD / "public").mkdir()
shutil.copytree(all_routes / "public/marketing", CLOUD / "public/marketing")
original = all_routes / "app"
for name in sorted(ROOT_PATHS):
    asset = original / name
    if asset.is_dir():
        shutil.copytree(asset, APP / name)
    else:
        shutil.copy2(asset, APP / name)
for name in ("layout.tsx", "page.tsx"):
    shutil.copy2(original / "[locale]" / name, LOCALE / name)
for name in sorted(PUBLIC_SECTIONS):
    shutil.copytree(original / "[locale]" / name, LOCALE / name)

# Root redirect is delivered by the static host. The root HTML fallback preserves the homepage.
(APP / "page.tsx").write_text('export { default } from "./[locale]/page";\n')
replace(APP / "layout.tsx", 'import { SWRProvider } from "@/lib/swr-provider";\nimport PersonaSwitcher from "@/components/PersonaSwitcher";\n', "")
replace(APP / "layout.tsx", '  manifest: "/manifest.json",\n', "")
replace(APP / "layout.tsx", '          <SWRProvider>\n            {children}\n            <PersonaSwitcher />\n          </SWRProvider>', '          {children}')
replace(INTERNAL_COPY, ', [c.signIn, "/login"]', "")
security = LOCALE / "security/page.tsx"
line = next(item for item in security.read_text().splitlines(keepends=True) if '<LocaleLink href="/login"' in item)
replace(security, line, "")
header = CLOUD / "src/components/marketing-header.tsx"
replace(header, 'MarketingHeader({ authenticated = false }: { authenticated?: boolean })', 'MarketingHeader()')
replace(header, 'href={authenticated ? "/dashboard" : "/pilot"}', 'href="/pilot"')
replace(header, '{authenticated ? copy.workspace : copy.pilot}', '{copy.pilot}')
for file in sorted(APP.rglob("*.ts*")):
    body = file.read_text()
    updated = body.replace("https://runory.vercel.app", DOMAIN)
    if updated != body:
        file.write_text(updated)


# Replace invitation links with the existing self-hosted engineering release.
# The pilot page and application routes never enter the export.
preview = CLOUD / "src/components/marketing-preview-link.tsx"
preview.write_text(
    '"use client";\n'
    'import type { ComponentProps } from "react";\n'
    'import { ArrowRight } from "lucide-react";\n'
    'import { useI18n } from "@/i18n/locale-provider";\n\n'
    'export function MarketingPreviewLink({ className }: Pick<ComponentProps<"a">, "className">) {\n'
    '  const { locale } = useI18n();\n'
    f'  return <a href="{PREVIEW}" className={{className}}>{{locale === "zh" ? "查看自托管工程预览" : "View self-hosted engineering preview"}} <ArrowRight size={{16}} /></a>;\n'
    '}\n'
)
for file in [*APP.rglob("*.tsx"), *sorted((CLOUD / "src/components").glob("marketing*.tsx")), *sorted((CLOUD / "src/components/marketing").glob("*.tsx"))]:
    body = file.read_text()
    body, count = re.subn(
        r'<(?P<tag>LocaleLink|Link)\b(?P<attrs>[^>]*\bhref="/pilot"[^>]*)>[\s\S]*?</(?P=tag)>',
        lambda m: '<MarketingPreviewLink' + (
            (' ' + (found := re.search(r'className="[^"]+"', m['attrs'])).group(0))
            if re.search(r'className="[^"]+"', m['attrs']) else ''
        ) + ' />',
        body,
    )
    if count:
        statement = 'import { MarketingPreviewLink } from "@/components/marketing-preview-link";\n'
        offset = body.find('\n') + 1 if body.startswith('"use client";') else 0
        file.write_text(body[:offset] + statement + body[offset:])

replace(INTERNAL_COPY, ', [c.focusedPilot, "/pilot"]', "")
replace(INTERNAL_COPY, '        [zh ? "规划聚焦试点" : "Plan a Focused Pilot", "/pilot", zh ? "从一个可衡量流程开始，快速验证实际运营价值。" : "Start with one measurable workflow and validate operational value quickly."],',
        f'        [zh ? "自托管工程预览" : "Self-hosted engineering preview", "{PREVIEW}", zh ? "在 Linux amd64 Docker 环境评估已验收的发行物。" : "Evaluate the verified release on Linux amd64 with Docker."],')
replace(INTERNAL_COPY, '{c.pilotEyebrow}', '{zh ? "工程预览" : "Engineering preview"}')
replace(INTERNAL_COPY, '{c.pilotTitle}', '{zh ? "在自己的 Linux 环境中试用 Runory。" : "Evaluate Runory in your own Linux environment."}')
replace(header, 'import Link from "next/link";\n', '')

# Keep actual trial fixtures and unverified availability claims outside the public export.
home = CLOUD / "src/components/marketing/runory-home-v2.tsx"
replace(home, '生产环境已打通" : "Running in production', '语音接单架构" : "Voice intake architecture')
replace(home, '当前生产链路采用 Twilio 接入真实电话号码与 PSTN，Retell AI 负责实时对话与 Tool Calling，Runory 完成业务执行。', '在参考架构中，Twilio 负责电话接入与 PSTN，Retell AI 负责实时对话与工具调用，Runory 负责业务执行。')
replace(home, 'Our live stack uses Twilio for real phone numbers and PSTN access, Retell AI for real-time conversation and tool calling, and Runory for business execution.', 'The reference architecture uses Twilio for PSTN access, Retell AI for real-time conversation and tool calling, and Runory for business execution.')
replace(home, '聚焦试点" : "Focused pilot', '工程预览" : "Engineering preview')
replace(home, '选择一个可衡量的 CRM、销售、接单或 FSM 流程，在 1–2 周内验证数据、角色、规则和执行闭环。', '通过已验收的自托管工程预览，了解 FSM 与销售报价 Pack，以及如何通过授权的 MCP 操作业务记录。')
replace(home, 'Choose one measurable CRM, sales, intake, or FSM workflow and validate the data, roles, rules, and execution loop in 1–2 weeks.', 'Use the verified self-hosted engineering preview to explore FSM, Sales Quote, and scoped business operations through MCP.')
voice = LOCALE / "voice/page.tsx"
replace(voice, '已在生产环境打通" : "Live production integration', '参考集成" : "Reference integration')
replace(voice, '当前使用 Twilio，但架构并不绑定 Twilio。" : "Twilio in production, without locking the architecture to Twilio.', 'Twilio 是参考架构中的 SIP 服务商。" : "Twilio is the SIP provider in the reference architecture.')
replace(voice, 'Runory 当前的生产链路采用 Twilio + Retell AI。', 'Runory 的参考语音架构采用 Twilio + Retell AI。')
replace(voice, 'Runory currently operates with Twilio and Retell AI in production.', 'The reference voice architecture uses Twilio and Retell AI.')
replace(voice, '当前生产组合" : "Current production stack', '参考服务商组合" : "Reference providers')


replace(APP / "sitemap.ts", '    "/pilot",\n', '')
replace(APP / "sitemap.ts", 'route === "/pilot" ? 0.9 : ', '')

for name in ('robots.ts', 'sitemap.ts'):
    file = APP / name
    file.write_text(file.read_text().replace('\n\n', '\n\nexport const dynamic = "force-static";\n\n', 1))

(CLOUD / "next.config.ts").write_text(
    'import type { NextConfig } from "next";\n'
    'const config: NextConfig = { output: "export", trailingSlash: true };\n'
    'export default config;\n'
)
cfg = json.loads((CLOUD / "tsconfig.json").read_text())
cfg["include"] = ["next-env.d.ts", "src/app/**/*.ts", "src/app/**/*.tsx", ".next/types/**/*.ts"]
(CLOUD / "tsconfig.json").write_text(json.dumps(cfg, indent=2) + "\n")
(RECEIPT / "build-input.json").write_text(json.dumps({
    "sourceCommit": SOURCE, "canonical": DOMAIN, "locales": ["en", "zh"],
    "marketingSections": sorted(PUBLIC_SECTIONS),
    "publicAssets": ["robots.txt", "sitemap.xml", "llms.txt", "marketing image assets", "Next static assets"],
    "exclusion": "allowlisted source routes; no middleware, login, access, service worker or server API",
}, indent=2) + "\n")
