"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import Script from "next/script";
import { CLOUD_HOST } from "@/lib/cloud-measurement";
import { trackPage } from "@/lib/cloud-measurement-client";

// The shared consent script handles the initial view, late opt-in and deduplication.
// Never hand it search parameters, fragments or a workspace-specific route.
export default function CloudMeasurement() {
  const path = usePathname();
  useEffect(() => {
    if (window.location.host === CLOUD_HOST) trackPage();
  }, [path]);
  return <Script src="/runory-analytics.js" strategy="afterInteractive" />;
}
