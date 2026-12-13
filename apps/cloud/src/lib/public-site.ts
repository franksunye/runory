import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/i18n/config";
import { CLOUD_HOST } from "@/lib/cloud-measurement";
import { publicPageLocales } from "@/lib/public-marketing-routes";

type PublicSiteEnvironment = Readonly<Record<string, string | undefined>>;

const LEGACY_PUBLIC_ORIGIN = `https://${CLOUD_HOST}`;
const WEBSITE_ORIGIN = "https://getrunory.com";

// Static metadata cannot use request headers. Scope this to the official
// production project, never just the legacy fallback used by other installs.
export function isCloudMarketingMirror(env: PublicSiteEnvironment = process.env): boolean {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production" || env.RUNORY_DEMO_ENABLED === "true"
      || env.RUNORY_SELF_HOST_CANDIDATE === "1" || env.PLATFORM_DEPLOYMENT_MODE === "local"
      || env.RUNORY_ISOLATED_VERIFICATION === "true") return false;
  const site = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/$/, "");
  if (site && site !== WEBSITE_ORIGIN && site !== LEGACY_PUBLIC_ORIGIN) return false;
  const project = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return project ? project === CLOUD_HOST : env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "") === LEGACY_PUBLIC_ORIGIN;
}

export function getPublicSiteOrigin(env: PublicSiteEnvironment = process.env): string {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim() || env.NEXT_PUBLIC_APP_URL?.trim() || LEGACY_PUBLIC_ORIGIN;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    throw new Error("The public site URL must be an absolute HTTP(S) origin.");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("The public site URL must be an HTTP(S) origin without credentials, a path, query, or fragment.");
  }
  return isCloudMarketingMirror(env) ? WEBSITE_ORIGIN : url.origin;
}

export function publicPageUrl(path: string, locale: Locale = DEFAULT_LOCALE): string {
  const suffix = path === "/" ? "" : path;
  if (suffix && (!suffix.startsWith("/") || suffix.startsWith("//") || /[?#]/.test(suffix))) {
    throw new Error("A public page path must be a root-relative path without a query or fragment.");
  }
  const origin = getPublicSiteOrigin();
  return `${origin}/${locale}${suffix}${isCloudMarketingMirror() ? "/" : ""}`;
}

export function publicPageLanguages(path: string): Record<string, string> {
  // The website has real Chinese translations even for Cloud's English-only pages.
  const languages = isCloudMarketingMirror() ? SUPPORTED_LOCALES : publicPageLocales(path);
  return {
    ...Object.fromEntries(languages.map((locale) => [locale === "zh" ? "zh-CN" : locale, publicPageUrl(path, locale)])),
    "x-default": publicPageUrl(path),
  };
}

export function isPublicDiscoveryEnabled(env: PublicSiteEnvironment = process.env): boolean {
  return env.RUNORY_DEMO_ENABLED !== "true" && env.VERCEL_ENV !== "preview";
}

export const PRIVATE_DISCOVERY_PATHS = [
  "/api", "/dashboard", "/w", "/admin", "/m", "/account", "/app", "/demo", "/login", "/access",
  ...SUPPORTED_LOCALES.flatMap((locale) => [`/${locale}/login`, `/${locale}/access`]),
];

export function isPrivateDiscoveryPath(pathname: string): boolean {
  return PRIVATE_DISCOVERY_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}
