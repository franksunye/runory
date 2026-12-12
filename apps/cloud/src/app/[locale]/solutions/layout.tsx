import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Service Business Solutions",
  description: "Explore Runory's field service scenarios, reusable business capabilities, and governed Agent execution.",
  path: "/solutions",
});

export default function SolutionsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
