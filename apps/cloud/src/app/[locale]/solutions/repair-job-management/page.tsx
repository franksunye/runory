import { RepairJobSolution } from "@/components/marketing/repair-evaluation-page";
import { createMarketingMetadata } from "@/lib/marketing-metadata";
import { REPAIR_SOLUTION_PATH } from "@/lib/repair-workflow-content";

export const generateMetadata = createMarketingMetadata({
  title: "Repair Work Order Software for Small Field Teams",
  description: "Connect repair requests, customers, service sites and visits. Explore Runory's maintained field-service template, PC/PWA roles and supported evaluation path.",
  path: REPAIR_SOLUTION_PATH,
});

export default RepairJobSolution;
