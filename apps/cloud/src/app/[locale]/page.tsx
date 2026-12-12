import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { MarketingFooter } from "@/components/marketing-footer";
import { MarketingHeader } from "@/components/marketing-header";
import { AgentRuntimePositioning } from "@/components/marketing/agent-runtime-positioning";
import { RunoryHomeV2 } from "@/components/marketing/runory-home-v2";

export const generateMetadata = createMarketingMetadata({
  title: "Agent-native Operating System for Service Businesses",
  description: "Explore reusable field service capabilities, governed Agent operation, and the supported Runory engineering preview.",
  path: "",
});

/**
 * Static homepage. No auth check, no client-side state — fully pre-rendered
 * at build time for each locale. The primary CTA opens the repair evaluation path.
 */
export default function LandingPage() {
  return (
    <main className="min-h-screen bg-[#fbf8f1] text-neutral-950">
      <MarketingHeader />
      <RunoryHomeV2 />
      <AgentRuntimePositioning />
      <MarketingFooter />
    </main>
  );
}
