import CloudMeasurement from "@/components/CloudMeasurement";
import { cloudMeasurementEnabled } from "@/lib/cloud-measurement";
import type { Metadata } from "next";
import { getPublicSiteOrigin, isPublicDiscoveryEnabled } from "@/lib/public-site";
import "./globals.css";
import { DEFAULT_LOCALE } from "@/i18n/config";
import { LocaleProvider } from "@/i18n/locale-provider";
import { SWRProvider } from "@/lib/swr-provider";
import PersonaSwitcher from "@/components/PersonaSwitcher";
import DemoBanner from "@/components/DemoBanner";
import { isDemoDeploymentConfigured } from "@runory/platform-core";

const siteUrl = getPublicSiteOrigin();
const canIndex = isPublicDiscoveryEnabled();
const isDemo = isDemoDeploymentConfigured();

export const metadata: Metadata = {
  title: { default: "Runory | Agent-native Operating System for Service Businesses", template: "%s | Runory" },
  description:
    "Runory is an Agent-native business operating system for SME service businesses, combining CRM, Sales, Voice Intake, and FSM in one governed runtime.",
  keywords: [
    "Agent-native software",
    "SME operating system",
    "field service management",
    "FSM software",
    "voice intake",
    "CRM for service businesses",
    "AI agent business software",
    "service operations platform",
  ],
  metadataBase: new URL(siteUrl),
  manifest: "/manifest.json",
  robots: { index: canIndex, follow: canIndex, googleBot: { index: canIndex, follow: canIndex, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 } },
  openGraph: {
    title: "Runory | Agent-native Operating System for Service Businesses",
    description:
      "CRM, Sales, Voice Intake, and FSM unified in one governed runtime, designed to work with external Super Agents.",
    type: "website",
    url: siteUrl,
    siteName: "Runory",
  },
  twitter: {
    card: "summary_large_image",
    title: "Runory | Agent-native Operating System for Service Businesses",
    description:
      "Connect customer conversations, business workflows, and external Agents in one governed operating system.",
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${siteUrl}/#organization`,
      name: "Runory",
      url: siteUrl,
      sameAs: ["https://github.com/franksunye/runory"],
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${siteUrl}/#software`,
      name: "Runory",
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: siteUrl,
      description:
        "An Agent-native business operating system that unifies CRM, Sales, Voice Intake, and FSM with governed execution.",
      featureList: ["CRM", "Sales", "Voice and messaging intake", "Field service management", "Agent interface", "Governed commands", "Audit"],
      publisher: { "@id": `${siteUrl}/#organization` },
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // No cookies() call — this enables static generation for all routes.
  // The [locale] layout overrides LocaleProvider with the URL-based locale
  // for marketing pages. App pages (/dashboard, /m, etc.) use this provider
  // and read the actual locale from the cookie on the client side.
  return (
    <html lang="en">
      <body data-runory-demo={isDemo || undefined}>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
        {!isDemo && cloudMeasurementEnabled() && <CloudMeasurement />}
        <LocaleProvider initialLocale={DEFAULT_LOCALE}>
          <SWRProvider>
            {isDemo && <DemoBanner />}
            {children}
            <PersonaSwitcher />
          </SWRProvider>
        </LocaleProvider>
      </body>
    </html>
  );
}
