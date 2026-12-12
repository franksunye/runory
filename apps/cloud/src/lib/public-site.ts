import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@/i18n/config";
import { publicPageLocales } from "@/lib/public-marketing-routes";

type PublicSiteEnvironment = Readonly<Record<string, string | undefined>>;

// Preserve the existing deployment fallback until the production domain is
// verified. Deployment owners should configure the canonical public origin.
const LEGACY_PUBLIC_ORIGIN = "https://runory.vercel.app";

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
  return url.origin;
}

export function publicPageUrl(path: string, locale: Locale = DEFAULT_LOCALE): string {
  const suffix = path === "/" ? "" : path;
  if (suffix && (!suffix.startsWith("/") || suffix.startsWith("//") || /[?#]/.test(suffix))) {
    throw new Error("A public page path must be a root-relative path without a query or fragment.");
  }
  return `${getPublicSiteOrigin()}/${locale}${suffix}`;
}

export function publicPageLanguages(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(publicPageLocales(path).map((locale) => [locale === "zh" ? "zh-CN" : locale, publicPageUrl(path, locale)])),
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
