import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDemoDeploymentConfigured } from "@runory/platform-core";
import DemoEntry from "@/components/DemoEntry";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Demo", robots: { index: false, follow: false } };

export default function DemoPage() {
  if (!isDemoDeploymentConfigured()) notFound();
  return <DemoEntry />;
}
