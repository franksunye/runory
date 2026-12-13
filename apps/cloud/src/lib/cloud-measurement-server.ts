import type { NextRequest } from "next/server";
import { businessTable, isPlatformAdmin, queryOne, TABLES, type RequestContext } from "@runory/platform-core";
import { CLOUD_HOST, MILESTONE_HEADER, cloudMeasurementEnabled } from "./cloud-measurement";

function eligible(request: NextRequest, email: string | null | undefined) {
  if (!email || isPlatformAdmin(email)) return false;
  return cloudMeasurementEnabled() && (request.headers.get("host") ?? request.nextUrl.host) === CLOUD_HOST
    && request.headers.get(MILESTONE_HEADER) === "request"
    && !/@(?:getrunory\.com|example\.(?:com|net|org))$|\.(?:example|test|invalid|localhost)$/i.test(email);
}

// The response header contains a fixed event name only. It is NOT an identity,
// authorization input or proof of an independently acquired business.
export function accountMilestone(
  request: NextRequest, response: Response, email: string | null | undefined, event: "sign_up" | "login" | "workspace_created",
) {
  if (response.ok && eligible(request, email)) response.headers.set(MILESTONE_HEADER, event);
}

// An append-only dispatch receipt establishes ordering even when an earlier
// visit has since been cancelled. Check the actual, tenant-scoped reservation,
// customer and matching service site. A conflicting first dispatch doesn't count.
// This is an activation candidate only, never a claim about the customer's intent.
const firstConfirmedVisit = `
  AND EXISTS (
    SELECT 1 FROM ${TABLES.domainEvents} e
    JOIN ${businessTable("work_order")} w ON w.workspace_id=e.workspace_id AND w.id=e.aggregate_id
    JOIN ${businessTable("company")} c ON c.workspace_id=e.workspace_id AND c.id=w.company_id
    JOIN ${businessTable("service_site")} s ON s.workspace_id=e.workspace_id AND s.id=w.service_site_id AND s.company_id=c.id
    JOIN ${businessTable("service_visit")} v ON v.workspace_id=e.workspace_id
      AND v.id=json_extract(e.payload_json,'$.visitId') AND v.work_order_id=w.id AND v.status='scheduled'
    JOIN ${TABLES.scheduleEntries} r ON r.workspace_id=e.workspace_id AND r.id=v.schedule_entry_id
      AND r.subject_type='service_visit' AND r.subject_id=v.id AND r.status='confirmed' AND r.conflict_state='none'
    WHERE e.workspace_id=a.workspace_id AND e.id=? AND e.actor_type='user' AND e.event_type='work_order.visit_created'
      AND json_extract(e.payload_json,'$.conflictState')='none' AND v.technician_id IS NOT NULL
      AND lower(trim(coalesce(w.source,''), char(9,10,11,12,13,32,160,12288))) NOT IN ('demo','test','sample','synthetic')
      AND NOT EXISTS (
        SELECT 1 FROM ${TABLES.domainEvents} prev WHERE prev.workspace_id=e.workspace_id
          AND prev.event_type='work_order.visit_created' AND prev.rowid<e.rowid
          AND json_extract(prev.payload_json,'$.conflictState')='none'
      )
  )`;

export async function starterMilestone(
  request: NextRequest, response: Response, ctx: RequestContext,
  outcome: { event: "template_installed" } | { event: "first_visit_scheduled"; eventId: string },
) {
  if (!response.ok || ctx.principal?.authMethod !== "session" || !ctx.workspaceId || ctx.organizationRole !== "owner"
    || !eligible(request, ctx.principal.email)) return;

  try {
    const visit = outcome.event === "first_visit_scheduled";
    const row = await queryOne(`SELECT 1 FROM ${TABLES.starterApplications} a
      WHERE a.workspace_id=? AND a.template_id='small-business-field-service'
        AND EXISTS (SELECT 1 FROM ${TABLES.packInstallations} p WHERE p.workspace_id=a.workspace_id AND p.pack_id='fsm-pack')
        AND NOT EXISTS (SELECT 1 FROM ${TABLES.packInstallations} p WHERE p.workspace_id=a.workspace_id
          AND (coalesce(p.demo_data_status,'')!='none' OR p.demo_data_loaded_at IS NOT NULL))
        ${visit ? firstConfirmedVisit : ""}`, visit ? [ctx.workspaceId, outcome.eventId] : [ctx.workspaceId]);
    if (row) response.headers.set(MILESTONE_HEADER, outcome.event);
  } catch {
    // Measurement is best-effort. Never fail or retry a completed operation.
  }
}
