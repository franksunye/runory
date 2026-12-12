import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { AgentRuntimeArticlePage } from "@/components/marketing/agent-runtime-article-page";

export const generateMetadata = createMarketingMetadata({ title: "Enterprise AI Still Needs a System of Record | Runory", description: "Why Agents can become the operating interface while business truth remains durable and governed.", type: "article", path: "/resources/enterprise-ai-system-of-record" });
type PageProps = { params: Promise<{ locale: string }> };

export default async function Page({ params }: PageProps) {
  const { locale } = await params;
  return <AgentRuntimeArticlePage slug="enterprise-ai-system-of-record" locale={locale} />;
}
