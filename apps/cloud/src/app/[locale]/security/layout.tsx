import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Security and Governed Execution",
  description: "Understand Runory identity, workspace permissions, audit, and Agent execution boundaries.",
  path: "/security",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
