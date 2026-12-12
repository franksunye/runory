import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { AgentRuntimeArticlePage } from "@/components/marketing/agent-runtime-article-page";

export const generateMetadata = createMarketingMetadata({ title: "From Vibe Coding to Governed Business Systems | Runory", description: "Why AI-generated applications need a governed business runtime before enterprises can depend on them.", type: "article", path: "/resources/vibe-coding-to-governed-business-systems" });
type PageProps = { params: Promise<{ locale: string }> };

export default async function Page({ params }: PageProps) {
  const { locale } = await params;
  return <AgentRuntimeArticlePage slug="vibe-coding-to-governed-business-systems" locale={locale} />;
}
