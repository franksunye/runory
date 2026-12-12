import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { loadModuleManifest, loadPackManifest, loadTemplateManifest } from "@runory/platform-core";
import RepairGuidePage, { generateMetadata as guideMetadata } from "@/app/[locale]/guides/assemble-repair-software-with-ai/page";
import RepairSolutionPage, { generateMetadata as solutionMetadata } from "@/app/[locale]/solutions/repair-job-management/page";
import RepairTemplatePage, { generateMetadata as templateMetadata } from "@/app/[locale]/templates/repair-work-order/page";
import SolutionsPage from "@/app/[locale]/solutions/page";
import { RunoryHomeV2 } from "@/components/marketing/runory-home-v2";
import sitemap from "@/app/sitemap";
import { GET as getLlmDiscovery } from "@/app/llms.txt/route";
import { middleware } from "@/middleware";
import {
  REPAIR_EVALUATION_BRIEF, REPAIR_VARIANTS, REPAIR_EVALUATION_LINKS, REPAIR_SOLUTION_PATH,
  REPAIR_GUIDE_PATH, REPAIR_STARTING_POINT, REPAIR_TEMPLATE_PATH,
} from "./repair-workflow-content";

const ui = vi.hoisted(() => ({ locale: "en" as "en" | "zh" }));
vi.mock("next/navigation", () => ({ usePathname: () => `/${ui.locale}${REPAIR_SOLUTION_PATH}` }));
vi.mock("@/i18n/locale-provider", () => ({
  useI18n: () => ({ locale: ui.locale, setLocale: vi.fn(), t: (key: string) => key }),
}));

beforeEach(() => {
  // Next handles JSX at build time; the Node test transform uses classic JSX.
  vi.stubGlobal("React", React);
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://public.example");
  vi.stubEnv("RUNORY_DEMO_ENABLED", "false");
  vi.stubEnv("VERCEL_ENV", "production");
  ui.locale = "en";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function hrefs(html: string) {
  return [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
}

function primaryContent(html: string) {
  const match = html.match(/<main lang="en">([\s\S]*?)<\/main>/);
  expect(match, "English primary content is present in the server-rendered HTML").not.toBeNull();
  return match![1];
}

describe("repair starting point stays grounded in the maintained catalog", () => {
  it("uses the official Pack's default compatible template and current source versions", () => {
    const pack = loadPackManifest(REPAIR_STARTING_POINT.packId);
    const template = loadTemplateManifest(REPAIR_STARTING_POINT.templateId);
    expect(pack).toMatchObject({ name: REPAIR_STARTING_POINT.packName, version: REPAIR_STARTING_POINT.packVersion, defaultTemplate: template.id });
    expect(template).toMatchObject({ name: REPAIR_STARTING_POINT.templateName, version: REPAIR_STARTING_POINT.templateVersion });
    // Template 1.0.0 retains its compatible range when the Pack gains an
    // additive minor release. The core Catalog suite checks SemVer resolution.
    expect(template.compatiblePacks).toContain(`${pack.id}:^1.0.0`);
    expect(pack.terminology).toEqual(expect.arrayContaining([expect.objectContaining({ object: "company", label: "Customer" })]));
  });

  it.each(REPAIR_STARTING_POINT.objects)("describes existing $label fields from a Pack module", (summary) => {
    const pack = loadPackManifest(REPAIR_STARTING_POINT.packId);
    const manifest = loadModuleManifest(summary.moduleId);
    expect(pack.modules).toContain(`${summary.moduleId}:^${summary.version}`);
    expect(manifest.version).toBe(summary.version);
    const object = manifest.objects.find((candidate) => candidate.key === summary.key);
    expect(object).toBeDefined();
    for (const field of summary.fields) {
      expect(object!.fields.some((candidate) => candidate.key === field.key), `${summary.moduleId}.${field.key}`).toBe(true);
    }
  });

  it("preserves the stated customer, site, job, visit and technician relationships", () => {
    const expectedRelations = [
      ["runory.service-site", "service_site", "company", "company_id"],
      ["runory.work-order", "work_order", "company", "company_id"],
      ["runory.work-order", "work_order", "service_site", "service_site_id"],
      ["runory.service-visit", "service_visit", "work_order", "work_order_id"],
      ["runory.service-visit", "service_visit", "technician", "technician_id"],
    ];
    for (const [moduleId, object, targetObject, foreignKey] of expectedRelations) {
      expect(loadModuleManifest(moduleId).relations).toEqual(expect.arrayContaining([
        expect.objectContaining({ object, targetObject, foreignKey, type: "many_to_one" }),
      ]));
    }
  });

  it("ties the published team responsibilities to actual Pack permissions", () => {
    const pack = loadPackManifest(REPAIR_STARTING_POINT.packId);
    for (const role of REPAIR_STARTING_POINT.roles) {
      const group = pack.permissionGroups?.find((candidate) => candidate.key === role.key);
      expect(group?.permissions, role.key).toEqual(expect.arrayContaining([...role.permissions]));
    }
    expect(pack.mobileNavigation?.map((entry) => entry.key)).toEqual(expect.arrayContaining(["today", "schedule", "work-orders"]));
  });
});

describe("repair discovery and evaluation without sign-in", () => {
  it("renders a concrete synthetic workflow and PC/PWA responsibilities in the solution's primary HTML", () => {
    const html = renderToStaticMarkup(createElement(RepairSolutionPage));
    const main = primaryContent(html);
    expect(main).toContain("Keep the repair request, site and next visit connected.");
    expect(main).toContain("Illustrative example · synthetic data");
    expect(main).toContain("Leak beneath a kitchen sink");
    expect(main).toContain("Sample Building, Unit 4");
    expect(main).toContain("Office · PC web");
    expect(main).toContain("Field · installable PWA");
    expect(hrefs(main)).toContain(`/en${REPAIR_TEMPLATE_PATH}`);
    expect(hrefs(main)).toContain(`/en${REPAIR_GUIDE_PATH}`);
    expect(main.match(/<h1\b/g)).toHaveLength(1);
  });

  it("renders useful fields, roles, source assets and a selectable brief before client JavaScript", () => {
    const main = primaryContent(renderToStaticMarkup(createElement(RepairTemplatePage)));
    for (const object of REPAIR_STARTING_POINT.objects) {
      expect(main).toContain(`aria-label="${object.label} fields"`);
      for (const field of object.fields) expect(main).toContain(field.label);
    }
    for (const role of REPAIR_STARTING_POINT.roles) expect(main).toContain(role.purpose);
    expect(main).toContain("a work order links to the customer and site");
    expect(main).toContain("each visit links to its work order and technician");
    expect(main).toContain("id=\"evaluation-brief\"");
    expect(main).toContain("starter.plan");
    expect(hrefs(main)).toContain(REPAIR_EVALUATION_LINKS.agentUsage + "#repair-assembly-examples");
    for (const variant of REPAIR_VARIANTS) {
      expect(main).toContain(variant.title);
      expect(main).toContain(variant.brief);
    }
    expect(main).toContain(renderToStaticMarkup(createElement("span", null, REPAIR_EVALUATION_BRIEF)).slice(6, -7));
    expect(hrefs(main)).toEqual(expect.arrayContaining([
      `/en${REPAIR_SOLUTION_PATH}`, `/en${REPAIR_GUIDE_PATH}`, REPAIR_EVALUATION_LINKS.template, REPAIR_EVALUATION_LINKS.pack,
      REPAIR_EVALUATION_LINKS.customization,
    ]));
  });

  it("keeps the public walkthrough tied to the catalog, both approval paths and the synthetic evidence", () => {
    const guide = primaryContent(renderToStaticMarkup(createElement(RepairGuidePage)));
    const template = primaryContent(renderToStaticMarkup(createElement(RepairTemplatePage)));
    expect(guide.match(/<h1\b/g)).toHaveLength(1);
    const pack = loadPackManifest(REPAIR_STARTING_POINT.packId);
    const starter = loadTemplateManifest(REPAIR_STARTING_POINT.templateId);
    expect(guide).toContain(`${starter.id}@${starter.version}`);
    expect(guide).toContain(`${pack.id}@${pack.version}`);
    expect(guide).toContain(`${pack.modules.length} modules in dependency order`);
    expect(loadModuleManifest("runory.service-visit").dependencies).toEqual(
      expect.arrayContaining(["runory.work-order", "runory.technician"]),
    );
    for (const variant of REPAIR_VARIANTS) {
      expect(guide).toContain(variant.title);
      expect(hrefs(guide)).toContain(`/en${REPAIR_TEMPLATE_PATH}#${variant.label}-brief`);
      expect(template).toContain(`id="${variant.label}-brief"`);
    }
    for (const token of [
      "v0.9.0 source interface", "workspace:read", "extensions:manage", "records:write",
      "starter.plan", "starter.apply", "starter.readiness", "workspace.capabilities",
      "technician.create_dispatchable", "technician.configure_dispatch", "extension.preview", "work_order_form", "pack.list",
      "work_order.triage", "work_order.create_visit", "tentative", "confirmed",
      "same idempotency key", "automated checks used synthetic data",
    ]) expect(guide).toContain(token);
    expect(hrefs(guide)).toEqual(expect.arrayContaining([
      REPAIR_EVALUATION_LINKS.assemblyEvidence, `/en${REPAIR_SOLUTION_PATH}`,
    ]));
  });

  it.each([RepairSolutionPage, RepairTemplatePage, RepairGuidePage])("offers the supported engineering-preview path without a mandatory pilot or protected Demo", (Page) => {
    const html = renderToStaticMarkup(createElement(Page));
    const links = hrefs(html);
    expect(links).toEqual(expect.arrayContaining(["#evaluate", "/en/login?starter=repair", REPAIR_EVALUATION_LINKS.releases, REPAIR_EVALUATION_LINKS.installation]));
    expect(links.some((href) => /\/(pilot|demo)(\/|$|[?#])/.test(href))).toBe(false);
    expect(html).toContain("Linux amd64 Docker/Compose");
    expect(html).toContain("local SQLite and attachment storage");
    expect(html).toContain("stdio MCP");
    expect(html).toContain("source features may be newer than its bundle");
    expect(html).toContain("self-serve Cloud starting flow is still being validated");
    expect(links.some((href) => href.includes("releases/download/"))).toBe(false);
  });

  it.each(["en", "zh"] as const)("links from the %s homepage and solutions index to the real English entry", (locale) => {
    ui.locale = locale;
    const home = renderToStaticMarkup(createElement(RunoryHomeV2));
    const solutions = renderToStaticMarkup(createElement(SolutionsPage));
    expect(hrefs(home)[0]).toBe(`/en${REPAIR_SOLUTION_PATH}`);
    expect(hrefs(solutions)).toContain(`/en${REPAIR_SOLUTION_PATH}`);
    expect(hrefs(home)).not.toContain(`/zh${REPAIR_SOLUTION_PATH}`);
    expect(hrefs(solutions)).not.toContain(`/zh${REPAIR_SOLUTION_PATH}`);
    const template = renderToStaticMarkup(createElement(RepairTemplatePage));
    expect(hrefs(template)).not.toContain(`/zh${REPAIR_SOLUTION_PATH}`);
    expect(hrefs(template)).not.toContain(`/zh${REPAIR_TEMPLATE_PATH}`);
  });
});

describe("truthful English-first discovery metadata", () => {
  const pages = [
    { path: REPAIR_GUIDE_PATH, Page: RepairGuidePage, metadata: guideMetadata },
    { path: REPAIR_SOLUTION_PATH, Page: RepairSolutionPage, metadata: solutionMetadata },
    { path: REPAIR_TEMPLATE_PATH, Page: RepairTemplatePage, metadata: templateMetadata },
  ];

  it.each(pages)("aligns $path metadata, visible breadcrumbs, structured data and sitemap", async ({ path, Page, metadata }) => {
    const canonical = `https://public.example/en${path}`;
    for (const locale of ["en", "zh"]) {
      const result = await metadata({ params: Promise.resolve({ locale }) });
      expect(result.alternates?.canonical).toBe(canonical);
      expect(result.alternates?.languages).toEqual({ en: canonical, "x-default": canonical });
      expect(result.openGraph?.url).toBe(canonical);
    }
    expect(sitemap().find((entry) => entry.url === canonical)).toBeDefined();
    expect(sitemap().some((entry) => entry.url === `https://public.example/zh${path}`)).toBe(false);
    const html = renderToStaticMarkup(createElement(Page));
    expect(html).toContain('aria-label="Breadcrumb"');
    const script = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(script).not.toBeNull();
    const data = JSON.parse(script![1]) as { "@graph": Array<Record<string, unknown>> };
    expect(data["@graph"].find((item) => item["@type"] === "WebPage")).toMatchObject({ url: canonical, inLanguage: "en" });
    expect(data["@graph"].every((item) => ["WebPage", "BreadcrumbList"].includes(String(item["@type"])))).toBe(true);
    expect(script![1]).not.toMatch(/"(offers|aggregateRating|review)"/);
  });

  it.each(pages)("routes the unprefixed $path to the English guide set and publishes its canonical link", async ({ path }) => {
    const response = middleware(new NextRequest(`https://public.example${path}`, { headers: { "accept-language": "zh-CN" } }));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`https://public.example/en${path}`);
    expect(response.headers.get("x-robots-tag")).toBeNull();
    const discovery = await getLlmDiscovery().text();
    expect(discovery).toContain(`https://public.example/en${path}`);
    expect(discovery).not.toContain(`https://public.example/zh${path}`);
  });
});
