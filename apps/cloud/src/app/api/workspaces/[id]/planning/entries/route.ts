import { NextRequest } from "next/server";
import {
  getPlanningSubjectProjection,
  getScheduleEntryPage,
  queryAll,
  resolveUserResourceIds,
  hasOperationalTeamAccess,
  TABLES,
  type ScheduleEntry,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { successResponse, handleError, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface ScheduleEntryWithResource extends Omit<ScheduleEntry, "status"> {
  /** Effective business status shown across every Planning view. */
  status: string;
  /** Original schedule lifecycle retained for audit/reschedule operations. */
  scheduleStatus: ScheduleEntry["status"];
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

interface SubjectRow {
  id: string;
  title: string | null;
  status: string | null;
}

interface SubjectInfo {
  name: string | null;
  status: string | null;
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

    const subjectMap = new Map<string, SubjectInfo>();
    const subjectIdsByType = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (!getPlanningSubjectProjection(entry.subjectType) || !entry.subjectId) continue;
      const ids = subjectIdsByType.get(entry.subjectType) ?? new Set<string>();
      ids.add(entry.subjectId);
      subjectIdsByType.set(entry.subjectType, ids);
    }

    for (const [entrySubjectType, subjectIds] of subjectIdsByType) {
      const ids = [...subjectIds];
      if (ids.length === 0) continue;
      const projection = getPlanningSubjectProjection(entrySubjectType);
      if (!projection) continue;
      const placeholders = ids.map(() => "?").join(",");
      const statusSelection = projection.statusColumn
        ? `, ${projection.statusColumn} AS status`
        : ", NULL AS status";
      const rows = await queryAll<SubjectRow>(
        `SELECT id, ${projection.titleColumn} AS title${statusSelection} FROM ${projection.table}
         WHERE workspace_id = ? AND id IN (${placeholders})`,
        [workspaceId, ...ids]
      );
      for (const row of rows) {
        const effectiveStatus = row.status && projection.statusMap?.[row.status]
          ? projection.statusMap[row.status]
          : null;
        subjectMap.set(`${entrySubjectType}:${row.id}`, { name: row.title, status: effectiveStatus });
      }
    }

    const enriched: ScheduleEntryWithResource[] = entries.map((entry) => {
      const resource = resourceMap.get(entry.resourceId);
      const subject = subjectMap.get(`${entry.subjectType}:${entry.subjectId}`);
      return {
        ...entry,
        status: subject?.status ?? entry.status,
        scheduleStatus: entry.status,
        resourceName: resource?.display_name ?? null,
        resourceType: resource?.resource_type ?? null,
        resourceAvatarUrl: resource?.avatar_url ?? null,
        subjectName: subject?.name ?? null,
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
