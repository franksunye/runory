import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Waterproofing Repair Workflow",
  description: "Explore the repair request, quote review, work order, and field evidence workflow in Runory.",
  path: "/solutions/waterproofing-repair",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
