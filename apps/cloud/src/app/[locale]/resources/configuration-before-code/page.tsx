import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { AgentRuntimeArticlePage } from "@/components/marketing/agent-runtime-article-page";

export const generateMetadata = createMarketingMetadata({ title: "Configuration Before Code Generation | Runory", description: "Why enterprise Agent systems should compose trusted capabilities before generating new application code.", type: "article", path: "/resources/configuration-before-code" });
type PageProps = { params: Promise<{ locale: string }> };

export default async function Page({ params }: PageProps) {
  const { locale } = await params;
  return <AgentRuntimeArticlePage slug="configuration-before-code" locale={locale} />;
}
