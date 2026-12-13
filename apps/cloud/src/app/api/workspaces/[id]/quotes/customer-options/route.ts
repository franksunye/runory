import type { NextRequest } from "next/server";
import {
  businessTable, checkSoftDeleteColumns, getObject, getRecord, queryAll, requireApiKeyScope, requireBusinessPermission,
} from "@runory/platform-core";
import { requireWorkspaceContext } from "@/lib/auth";
import { getOrCreateRequestId, handleError, invalidInput, successResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

// A Sales Quote creator may choose an existing contact or site for one visible
// company without gaining access to the CRM directory, contact details or notes.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  try {
    const { id } = await params;
    const { ctx, workspaceId } = await requireWorkspaceContext(request, id, "member");
    await requireBusinessPermission(ctx, "quote.create");
    // A read-only key must not inherit quote creation rights from its owner.
    if (ctx.principal) requireApiKeyScope(ctx.principal, "records:write", workspaceId);
    const query = request.nextUrl.searchParams;
    const target = query.get("target");
    if (target !== "contact" && target !== "service_site") {
      return invalidInput("Expected a quote contact or service site", ctx.requestId);
    }
    const companyField = target === "contact" ? "primary_company_id" : "company_id";
    const companyId = query.get(`filter.${companyField}`);
    if (!companyId) return invalidInput("Select a company first", ctx.requestId);

    const options = (rows: Array<{ id: string; name: string }>) =>
      successResponse(rows, 200, ctx.requestId, "private, no-store");
    const requiredObjects = await Promise.all(["quote", "company", target].map(key => getObject(workspaceId, key)));
    if (!ctx.principal || !requiredObjects.every(Boolean)) return options([]);
    const visibilityScope = { userId: ctx.principal.userId, role: ctx.workspaceRole, organizationRole: ctx.organizationRole };
    if (!await getRecord(workspaceId, "company", companyId, { visibilityScope })) return options([]);

    // Search only the returned label. A match on an invisible address, email or
    // phone number would expose information even if the column was never sent.
    const contactId = target === "service_site" && query.get("filter.primary_contact_id");
    const softDelete = await checkSoftDeleteColumns(businessTable(target));
    const contactSoftDelete = contactId && await checkSoftDeleteColumns(businessTable("contact"));
    const rows = await queryAll<{ id: string; name: string }>(
      `SELECT t.id, t.name FROM ${businessTable(target)} t
       WHERE t.workspace_id = ? AND t.${companyField} = ?
       ${softDelete.deletedAt ? "AND t.deleted_at IS NULL" : ""}
       AND instr(lower(t.name), lower(?)) > 0
       ${target === "service_site" ? "AND t.status = 'active'" : ""}
       ${contactId ? `AND t.primary_contact_id = ? AND EXISTS (
         SELECT 1 FROM ${businessTable("contact")} c
         WHERE c.workspace_id = t.workspace_id AND c.id = t.primary_contact_id
           AND c.primary_company_id = t.company_id
           ${contactSoftDelete && contactSoftDelete.deletedAt ? "AND c.deleted_at IS NULL" : ""}
       )` : ""}
       ORDER BY t.name, t.id LIMIT 20`,
      [workspaceId, companyId, query.get("search")?.trim() ?? "", ...(contactId ? [contactId] : [])],
    );
    return options(rows);
  } catch (e) {
    return handleError(e, requestId);
  }
}
