import { NextRequest } from "next/server";
import {
  readPlanningBusinessContext,
  getScheduleEntryPage,
  queryAll,
  resolveUserResourceIds,
  hasOperationalTeamAccess,
  TABLES,
  type ScheduleEntry,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";
import { readDemoTechnicianPortraits } from "@/lib/demo-technician-portraits";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface ScheduleEntryWithResource extends Omit<ScheduleEntry, "status"> {
  /** Effective business status shown across every Planning view. */
  status: string;
  /** Original schedule lifecycle retained for audit/reschedule operations. */
  scheduleStatus: ScheduleEntry["status"];
  subjectStatus: string | null;
  resourceName: string | null;
  resourceType: string | null;
  resourceAvatarUrl: string | null;
}

interface ResourceRow {
  id: string;
  display_name: string;
  resource_type: string;
  avatar_url: string | null;
}

// GET: Query schedule entries with filters (from, to, resourceIds, subjectType, status)
// Returns entries with resource info, subject info, status, location
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(
      request,
      id,
      "viewer"
    );

    const url = new URL(request.url);
    const from = url.searchParams.get("from") ?? undefined;
    const to = url.searchParams.get("to") ?? undefined;
    const overlap = url.searchParams.get("overlap") === "true";
    const subjectType = url.searchParams.get("subjectType") ?? undefined;
    const status = url.searchParams.get("status") ?? undefined;
    const resourceIdsParam = url.searchParams.get("resourceIds") ?? undefined;

    // Parse comma-separated resource IDs
    const requestedIds = resourceIdsParam ? [...new Set(resourceIdsParam.split(",").map((r) => r.trim()).filter(Boolean))] : undefined;
    const resourceIds = requestedIds?.slice(0, 100);
    let truncated = (requestedIds?.length ?? 0) > 100;

    // ── Row-level visibility (v0.5.2) ──
    // Non-admin/owner users only see schedule entries for their own resources
    // unless they explicitly request specific resource IDs (admin action).
    let effectiveResourceIds = resourceIds;
    const hasTeamScope = ctx.principal
      ? await hasOperationalTeamAccess(workspaceId, {
          userId: ctx.principal.userId,
          role: ctx.workspaceRole,
          organizationRole: ctx.organizationRole,
        })
      : false;
    if (!hasTeamScope && ctx.principal) {
      const userResourceIds = await resolveUserResourceIds(workspaceId, ctx.principal.userId);
      if (userResourceIds.length > 0) {
        // A query parameter is a filter, never an authorization grant. Members
        // may only narrow their own resources, not request someone else's.
        effectiveResourceIds = resourceIds
          ? resourceIds.filter((resourceId) => userResourceIds.includes(resourceId))
          : userResourceIds;
        if (effectiveResourceIds.length === 0) {
          return successResponse({ entries: [], total: 0, truncated }, 200, ctx.requestId);
        }
      } else {
        // No resource linked — see nothing
        return successResponse({ entries: [], total: 0, truncated }, 200, ctx.requestId);
      }
    }

    // If multiple resource IDs are specified, query for each and merge
    let entries: ScheduleEntry[];
    if (effectiveResourceIds && effectiveResourceIds.length > 1) {
      const allEntries: ScheduleEntry[] = [];
      const perResourceLimit = Math.max(1, Math.ceil(2_000 / effectiveResourceIds.length));
      for (const resourceId of effectiveResourceIds) {
        const partial = await getScheduleEntryPage(workspaceId, {
          resourceId,
          subjectType,
          from,
          to,
          overlap,
          limit: perResourceLimit,
        });
        truncated ||= partial.hasMore;
        allEntries.push(...partial.entries);
      }
      truncated ||= allEntries.length > 2_000;
      // Sort merged results by start_at
      entries = allEntries
        .sort((a, b) => a.startAt.localeCompare(b.startAt))
        .slice(0, 2_000);
    } else {
      const page = await getScheduleEntryPage(workspaceId, {
        resourceId: effectiveResourceIds?.[0],
        subjectType,
        from,
        to,
        overlap,
        limit: 2_000,
      });
      entries = page.entries;
      truncated ||= page.hasMore;
    }

    // Enrich with resource info
    const resourceIdSet = new Set(entries.map((e) => e.resourceId));
    let resourceMap = new Map<string, ResourceRow>();

    if (resourceIdSet.size > 0) {
      const resourceIdsList = [...resourceIdSet];
      const placeholders = resourceIdsList.map(() => "?").join(",");
      const resourceRows = await queryAll<ResourceRow>(
        `SELECT r.id, r.display_name, r.resource_type, u.avatar_url
         FROM ${TABLES.resources} r
         LEFT JOIN ${TABLES.users} u ON u.id = r.user_id
         WHERE r.workspace_id = ? AND r.id IN (${placeholders})`,
        [workspaceId, ...resourceIdsList]
      );
      resourceMap = new Map(resourceRows.map((r) => [r.id, r]));
    }

    const business = await readPlanningBusinessContext(workspaceId, entries, {
      userId: ctx.principal!.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole,
    });
    const visibleEntries = entries.filter(entry => business.get(entry.id) !== null);
    const demoPortraits = await readDemoTechnicianPortraits(workspaceId,
      [...new Set(visibleEntries.filter(entry => !resourceMap.get(entry.resourceId)?.avatar_url).map(entry => entry.resourceId))]);

    const enriched: ScheduleEntryWithResource[] = visibleEntries.map((entry) => {
      const resource = resourceMap.get(entry.resourceId);
      const subject = business.get(entry.id);
      const locationVisible = entry.locationType !== "service_site" || subject?.locationVisible === true;
      return {
        ...entry,
        locationType: locationVisible ? entry.locationType : null,
        locationId: locationVisible ? entry.locationId : null,
        latitude: locationVisible ? entry.latitude : null,
        longitude: locationVisible ? entry.longitude : null,
        status: subject?.businessStatus ?? entry.status,
        scheduleStatus: entry.status,
        subjectStatus: subject?.subjectStatus ?? null,
        resourceName: resource?.display_name ?? null,
        resourceType: resource?.resource_type ?? null,
        resourceAvatarUrl: resource?.avatar_url ?? demoPortraits.get(entry.resourceId)?.avatarUrl ?? null,
        subjectName: subject?.subjectName ?? null,
        customerName: subject?.customerName ?? null,
        locationName: subject?.locationName ?? null,
        workOrderNumber: subject?.workOrderNumber ?? null,
        address: subject?.address ?? null,
      };
    });

    const filtered = status ? enriched.filter((entry) => entry.status === status) : enriched;
    return successResponse(
      { entries: filtered, total: filtered.length, truncated },
      200,
      ctx.requestId
    );
  } catch (e) {
    return handleError(e, requestId);
  }
}
