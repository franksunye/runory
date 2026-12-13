import type { MetadataRoute } from "next";
import { PUBLIC_MARKETING_PATHS, publicPageLocales } from "@/lib/public-marketing-routes";
import { isCloudMarketingMirror, isPublicDiscoveryEnabled, publicPageLanguages, publicPageUrl } from "@/lib/public-site";

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isPublicDiscoveryEnabled() || isCloudMarketingMirror()) return [];
  return PUBLIC_MARKETING_PATHS.flatMap((path) => publicPageLocales(path).map((locale) => ({
    url: publicPageUrl(path, locale),
    alternates: { languages: publicPageLanguages(path) },
    // Add lastModified only when an actual content revision date is maintained.
    // Build time is not evidence that the page content changed.
  })));
}
