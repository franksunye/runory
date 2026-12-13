import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { existsSync } from "node:fs";
import path from "node:path";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { GET as getLlmDiscovery } from "@/app/llms.txt/route";
import { generateMetadata as productMetadata } from "@/app/[locale]/product/layout";
import { generateMetadata as articleMetadata } from "@/app/[locale]/resources/governed-agent-runtime/page";
import { generateStaticParams as resourceSlugs } from "@/app/[locale]/resources/[slug]/page";
import { PUBLIC_MARKETING_PATHS } from "@/lib/public-marketing-routes";
import { middleware } from "@/middleware";
import { buildMarketingMetadata } from "@/lib/marketing-metadata";
import { getPublicSiteOrigin, publicPageUrl, isPrivateDiscoveryPath } from "@/lib/public-site";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://public.example/");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example");
  vi.stubEnv("RUNORY_DEMO_ENABLED", "false");
  vi.stubEnv("VERCEL_ENV", "production");
});
afterEach(() => vi.unstubAllEnvs());

describe("canonical public URLs", () => {
  it("prefers the public origin while preserving application fallback and removing a trailing slash", () => {
    expect(getPublicSiteOrigin()).toBe("https://public.example");
    expect(getPublicSiteOrigin({ NEXT_PUBLIC_APP_URL: "https://app.example/" })).toBe("https://app.example");
    expect(getPublicSiteOrigin({})).toBe("https://runory.vercel.app");
    expect(publicPageUrl("", "en")).toBe("https://public.example/en");
    expect(publicPageUrl("/product", "zh")).toBe("https://public.example/zh/product");
  });

  it.each(["invalid", "javascript:alert(1)", "https://user:secret@example.com", "https://example.com/en", "https://example.com?tracking=1", "https://example.com/#fragment"])("rejects an ambiguous or unsafe origin: %s", (value) => {
    expect(() => getPublicSiteOrigin({ NEXT_PUBLIC_SITE_URL: value })).toThrow(/public site URL/);
  });

  it.each(["//other.example/path", "https://other.example/path", "/product?tracking=1", "/product#section"])("does not accept a noncanonical page path: %s", (value) => {
    expect(() => publicPageUrl(value)).toThrow(/public page path/);
  });

  it("aligns localized page metadata, Open Graph and language alternates with sitemap destinations", async () => {
    const metadata = await productMetadata({ params: Promise.resolve({ locale: "zh" }) });
    expect(metadata.alternates).toEqual({
      canonical: "https://public.example/zh/product",
      languages: {
        en: "https://public.example/en/product",
        "zh-CN": "https://public.example/zh/product",
        "x-default": "https://public.example/en/product",
      },
    });
    expect(metadata.openGraph?.url).toBe(metadata.alternates?.canonical);
    const entry = sitemap().find((item) => item.url === metadata.alternates?.canonical);
    expect(entry?.alternates?.languages).toEqual(metadata.alternates?.languages);
  });

  it("gives a resource article its own canonical instead of the resource index URL", async () => {
    const metadata = await articleMetadata({ params: Promise.resolve({ locale: "en" }) });
    expect(metadata.alternates?.canonical).toBe("https://public.example/en/resources/governed-agent-runtime");
    expect(metadata.openGraph).toMatchObject({ type: "article" });
    expect(buildMarketingMetadata({ title: "Home", description: "Home", path: "" }).alternates?.canonical).toBe("https://public.example/en");
  });
});

describe("public discovery and private surfaces", () => {
  it("only advertises routes with an existing page or a supported dynamic resource slug", () => {
    const dynamicPaths = resourceSlugs().map(({ slug }) => `/resources/${slug}`);
    for (const route of PUBLIC_MARKETING_PATHS) {
      const hasStaticPage = existsSync(path.resolve(__dirname, `../app/[locale]${route}/page.tsx`));
      expect(hasStaticPage || dynamicPaths.includes(route), route).toBe(true);
    }
  });

  it("does not advertise the English-only repair page as a Chinese translation", () => {
    const route = "/solutions/waterproofing-repair";
    const metadata = buildMarketingMetadata({ title: "Repair", description: "Repair", path: route }, "zh");
    expect(metadata.alternates?.canonical).toBe(`https://public.example/en${route}`);
    expect(metadata.alternates?.languages).not.toHaveProperty("zh-CN");
    expect(sitemap().some((entry) => entry.url === `https://public.example/zh${route}`)).toBe(false);
  });

  it("publishes unique public localized pages without fabricated modification dates or private routes", () => {
    const entries = sitemap();
    expect(entries.length).toBeGreaterThan(0);
    expect(new Set(entries.map((entry) => entry.url)).size).toBe(entries.length);
    expect(entries.every((entry) => entry.lastModified === undefined)).toBe(true);
    expect(entries.every((entry) => !isPrivateDiscoveryPath(new URL(entry.url).pathname))).toBe(true);
    expect(entries.some((entry) => entry.url.endsWith("/en/docs"))).toBe(true);
    expect(entries.some((entry) => entry.url.endsWith("/zh/docs"))).toBe(true);
    expect(robots()).toMatchObject({ host: "https://public.example", sitemap: "https://public.example/sitemap.xml" });
  });

  it.each(["/m", "/m/w/ws/jobs", "/w/ws", "/api/workspaces", "/dashboard", "/admin", "/account", "/app", "/demo", "/en/login", "/zh/access"]) (
    "marks the private or session surface %s as noindex without changing its request handling", (path) => {
      const response = middleware(new NextRequest(`https://app.example${path}`));
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );

  it("keeps public pages discoverable and preserves locale redirects", () => {
    expect(middleware(new NextRequest("https://app.example/en/product")).headers.get("x-robots-tag")).toBeNull();
    const redirect = middleware(new NextRequest("https://app.example/product", { headers: { "accept-language": "zh-CN" } }));
    expect(redirect.headers.get("location")).toBe("https://app.example/zh/product");
    expect(redirect.status).toBe(307);
  });

  it.each(["demo", "preview"])("does not advertise or index the %s deployment", async (profile) => {
    vi.stubEnv(profile === "demo" ? "RUNORY_DEMO_ENABLED" : "VERCEL_ENV", profile === "demo" ? "true" : "preview");
    expect(robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    expect(sitemap()).toEqual([]);
    const response = getLlmDiscovery();
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("https://");
    expect(middleware(new NextRequest("https://app.example/en")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("publishes the configured localized links and bounded stdio/release support", async () => {
    const response = getLlmDiscovery();
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("https://public.example/en/product");
    expect(text).not.toContain("runory.vercel.app");
    expect(text).toContain("stdio transport");
    expect(text).toContain("Do not infer direct ChatGPT or universal client compatibility");
    expect(text).toContain("single-instance Linux amd64 Docker/Compose");
  });
});

describe("Runory Cloud copies of public marketing pages", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "runory.vercel.app");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", undefined);
  });

  it("uses the website URLs for every localized marketing page without advertising the Cloud copies", async () => {
    for (const path of PUBLIC_MARKETING_PATHS) {
      for (const locale of ["en", "zh"] as const) {
        const metadata = buildMarketingMetadata({ path, title: "Test", description: "Test" }, locale);
        expect(metadata.robots).toEqual({ index: false, follow: true });
        if (path === "/pilot") {
          expect(metadata.alternates).toBeNull();
          expect(metadata.openGraph?.url).toBeUndefined();
          continue;
        }
        const en = `https://getrunory.com/en${path}/`;
        const zh = `https://getrunory.com/zh${path}/`;
        const englishOnly = ["/solutions/waterproofing-repair", "/solutions/repair-job-management",
          "/templates/repair-work-order", "/guides/assemble-repair-software-with-ai"].includes(path);
        const canonical = locale === "en" || englishOnly ? en : zh;
        expect(metadata.alternates).toEqual({ canonical, languages: { en, "zh-CN": zh, "x-default": en } });
        expect(metadata.openGraph?.url).toBe(canonical);
      }
    }
    expect(sitemap()).toEqual([]);
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/", disallow: expect.arrayContaining(["/api", "/w"]) } });
    const discovery = await getLlmDiscovery().text();
    expect(discovery).toContain("https://getrunory.com/en/templates/repair-work-order/");
    expect(discovery).not.toContain("runory.vercel.app");
    expect(discovery).toContain("Current preview and matching installation guide: https://getrunory.com/en/docs/");
    expect(discovery).not.toContain("blob/main/deploy/self-host/AGENT-INSTALL.md");
  });

  it("keeps locale routing, login and account paths on the application host", () => {
    const app = "https://runory.vercel.app";
    const login = middleware(new NextRequest(app + "/login?starter=repair", { headers: { "accept-language": "zh" } }));
    expect(login.headers.get("location")).toBe(app + "/zh/login?starter=repair");
    expect(login.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    for (const path of ["/en/login?starter=repair", "/zh/access", "/account", "/w/ws", "/m"]) {
      const response = middleware(new NextRequest(app + path));
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });

  it("requires a production project or explicit application origin, never the implicit fallback", () => {
    const cloud = { VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "runory.vercel.app" };
    const explicit = { VERCEL: "1", VERCEL_ENV: "production", NEXT_PUBLIC_APP_URL: "https://runory.vercel.app/" };
    expect(getPublicSiteOrigin(explicit)).toBe("https://getrunory.com");
    expect(getPublicSiteOrigin({ ...explicit, VERCEL_PROJECT_PRODUCTION_URL: "other.vercel.app" })).toBe("https://runory.vercel.app");
    expect(getPublicSiteOrigin({ ...cloud, NEXT_PUBLIC_SITE_URL: "https://public.example" })).toBe("https://public.example");
    for (const override of [
      { VERCEL_PROJECT_PRODUCTION_URL: undefined }, { VERCEL_PROJECT_PRODUCTION_URL: "runory.vercel.app.test" },
      { VERCEL_ENV: "preview" }, { VERCEL: undefined }, { RUNORY_SELF_HOST_CANDIDATE: "1" },
      { RUNORY_DEMO_ENABLED: "true" }, { PLATFORM_DEPLOYMENT_MODE: "local" }, { RUNORY_ISOLATED_VERIFICATION: "true" },
    ]) expect(getPublicSiteOrigin({ ...cloud, ...override })).toBe("https://runory.vercel.app");
  });
});
