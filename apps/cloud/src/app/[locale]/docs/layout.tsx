import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Runory Documentation",
  description: "Read installation, workspace, Pack, Agent operation, and release documentation for Runory.",
  path: "/docs",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
