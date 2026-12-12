import type { MetadataRoute } from "next";
import { getPublicSiteOrigin, isPublicDiscoveryEnabled, PRIVATE_DISCOVERY_PATHS } from "@/lib/public-site";

export default function robots(): MetadataRoute.Robots {
  if (!isPublicDiscoveryEnabled()) return { rules: { userAgent: "*", disallow: "/" } };
  const base = getPublicSiteOrigin();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: PRIVATE_DISCOVERY_PATHS,
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
