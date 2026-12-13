import { MobileFieldReceipt } from "@/components/forms/MobileFieldReceipt";

export default async function VisitRecordPage({ params }: {
  params: Promise<{ workspaceId: string; visitId: string; submissionId: string }>;
}) {
  const scope = await params;
  return <MobileFieldReceipt key={JSON.stringify(scope)} {...scope} />;
}
