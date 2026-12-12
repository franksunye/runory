import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { AgentRuntimeArticlePage } from "@/components/marketing/agent-runtime-article-page";

export const generateMetadata = createMarketingMetadata({ title: "The Productionization Gap in AI-Generated Software | Runory", description: "Why AI-built CRM, CMS, and operations applications still need enterprise architecture and production hardening.", type: "article", path: "/resources/ai-software-productionization-gap" });
type PageProps = { params: Promise<{ locale: string }> };

export default async function Page({ params }: PageProps) {
  const { locale } = await params;
  return <AgentRuntimeArticlePage slug="ai-software-productionization-gap" locale={locale} />;
}
