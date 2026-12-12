import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "External Super Agent Interface for Service Operations",
  description: "Inspect Runory business capabilities and connect a compatible stdio MCP client using scoped credentials and governed operations.",
  path: "/agent",
  keywords: ["external AI agents", "MCP agent interface", "agent-native business software", "governed AI automation"],
});

export default function AgentLayout({ children }: { children: React.ReactNode }) {
  return children;
}
