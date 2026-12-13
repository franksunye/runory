import type { Metadata } from "next";
import { normalizeLocale, type Locale } from "@/i18n/config";
import { isCloudMarketingMirror, publicPageLanguages, publicPageUrl } from "@/lib/public-site";
import { publicPageLocales } from "@/lib/public-marketing-routes";

type MarketingMetadataInput = {
  title: string;
  description: string;
  path: string;
  keywords?: string[];
  type?: "website" | "article";
};

export function buildMarketingMetadata({ title, description, path, keywords = [], type = "website" }: MarketingMetadataInput, locale: Locale = "en"): Metadata {
  const locales = publicPageLocales(path);
  const mirror = isCloudMarketingMirror();
  // The legacy pilot is Cloud-only. Never point a crawler at a missing website URL.
  const canonical = mirror && path === "/pilot" ? undefined
    : publicPageUrl(path, locales.includes(locale) ? locale : locales[0]);
  return {
    title,
    description,
    keywords,
    ...(mirror && { robots: { index: false, follow: true } }),
    alternates: canonical ? { canonical, languages: publicPageLanguages(path) } : null,
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: "Runory",
      type,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

export function createMarketingMetadata(input: MarketingMetadataInput) {
  return async ({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> => {
    const { locale } = await params;
    return buildMarketingMetadata(input, normalizeLocale(locale));
  };
}
