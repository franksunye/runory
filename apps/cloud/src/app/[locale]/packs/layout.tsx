import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Reusable Business Packs",
  description: "Explore Runory business Packs, their capabilities, availability, and supported configuration.",
  path: "/packs",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
