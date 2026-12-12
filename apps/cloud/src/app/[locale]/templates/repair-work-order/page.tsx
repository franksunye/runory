import { RepairWorkOrderTemplate } from "@/components/marketing/repair-evaluation-page";
import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { REPAIR_TEMPLATE_PATH } from "@/lib/repair-workflow-content";

export const generateMetadata = createMarketingMetadata({
  title: "Repair Work Order Template",
  description: "Inspect Runory's official customer, site, work order and visit fields. Use a concrete brief to evaluate the maintained template with your supported AI Agent.",
  path: REPAIR_TEMPLATE_PATH,
});

export default RepairWorkOrderTemplate;
