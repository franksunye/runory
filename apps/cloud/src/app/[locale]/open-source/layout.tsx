import { createMarketingMetadata } from "@/lib/marketing-metadata";

export const generateMetadata = createMarketingMetadata({
  title: "Runory Open Source",
  description: "Review the Runory source repository, license, documentation, and supported installation preview.",
  path: "/open-source",
});

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
