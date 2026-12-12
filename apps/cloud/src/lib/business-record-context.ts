import type { RelatedRecordsConfig } from "@/components/ObjectDetailPage";
import { objectKeyToRouteSegment } from "./route-conversion";

type Backlink = { objectKey: string; foreignKey: string };
type ContextPanel = { object: string; field: string; en: string; zh: string; columns: string[] };

// A deliberate product presentation for customer/site/equipment context. Only
// relations actually installed in the workspace are rendered; read requests
// continue through the ordinary permission-filtered records endpoints.
const PANELS: Record<string, ContextPanel[]> = {
  company: [
    { object: "work_order", field: "company_id", en: "Service history", zh: "服务历史", columns: ["title", "status", "completed_at"] },
    { object: "asset", field: "company_id", en: "Customer equipment", zh: "客户设备", columns: ["name", "asset_type", "status"] },
    { object: "service_site", field: "company_id", en: "Service locations", zh: "服务地点", columns: ["name", "address"] },
    { object: "contact", field: "primary_company_id", en: "People to contact", zh: "客户联系人", columns: ["name", "title", "phone"] },
    { object: "quote", field: "company_id", en: "Quotes", zh: "报价", columns: ["title", "status", "grand_total"] },
  ],
  service_site: [
    { object: "work_order", field: "service_site_id", en: "Service history at this location", zh: "此地点的服务历史", columns: ["title", "status", "completed_at"] },
    { object: "asset", field: "service_site_id", en: "Equipment at this location", zh: "此地点的设备", columns: ["name", "asset_type", "status"] },
  ],
  asset: [
    { object: "work_order", field: "asset_id", en: "Equipment service history", zh: "设备服务历史", columns: ["title", "status", "completed_at"] },
  ],
};

export function businessRecordContext(objectKey: string, backlinks: Backlink[], locale: string): RelatedRecordsConfig[] {
  return (PANELS[objectKey] ?? [])
    .filter(panel => backlinks.some(link => link.objectKey === panel.object && link.foreignKey === panel.field))
    .map(panel => ({
      objectKey: panel.object, foreignKey: panel.field, label: locale === "zh" ? panel.zh : panel.en,
      routeBase: `/w/{workspaceId}/${objectKeyToRouteSegment(panel.object)}`,
      backlinkPresentation: { mode: "compact", limit: 5, columns: panel.columns.map(field => ({ field })) },
    }));
}
