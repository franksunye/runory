import type { MetadataRoute } from "next";
import { getPublicSiteOrigin, isCloudMarketingMirror, isPublicDiscoveryEnabled, PRIVATE_DISCOVERY_PATHS } from "@/lib/public-site";

export default function robots(): MetadataRoute.Robots {
  if (!isPublicDiscoveryEnabled()) return { rules: { userAgent: "*", disallow: "/" } };
  // Keep marketing pages crawlable so crawlers can see their noindex directive.
  const base = isCloudMarketingMirror() ? undefined : getPublicSiteOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: PRIVATE_DISCOVERY_PATHS,
    },
    ...(base && { sitemap: `${base}/sitemap.xml`, host: base }),
  };
}
