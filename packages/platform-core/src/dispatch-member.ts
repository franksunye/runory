import { TABLES } from "./contracts";
import { queryOne } from "./db";
import { createRequestContext, InvalidInputError, type WorkspaceRole, type OrganizationRole } from "./context";
import { canAccessWorkspace, hasBusinessPermission } from "./authorization";

export async function dispatchMember(workspaceId: string, userId: string) {
  const row = await queryOne<{
    display_name: string; role: WorkspaceRole | null; org_role: OrganizationRole | null;
  }>(`SELECT u.display_name, m.role, o.role AS org_role FROM ${TABLES.users} u
      LEFT JOIN ${TABLES.workspaceMemberships} m ON m.workspace_id=? AND m.user_id=u.id AND m.status='active'
      LEFT JOIN ${TABLES.workspaceTenants} t ON t.workspace_id=?
      LEFT JOIN ${TABLES.organizationMemberships} o ON o.organization_id=t.organization_id AND o.user_id=u.id AND o.status='active'
      WHERE u.id=? AND u.status='active'`, [workspaceId, workspaceId, userId]);
  if (!row) throw new InvalidInputError("Select an active workspace member.");
  const ctx = createRequestContext({
    principal: { userId, displayName: row.display_name, email: null, authMethod: "trust_headers" },
    workspaceId, workspaceRole: row.role, organizationRole: row.org_role,
  });
  if (!canAccessWorkspace(ctx, "write")) throw new InvalidInputError("Select an active workspace member with write access.");
  for (const permission of ["visit.execute", "assignment.respond", "forms.submission.submit", "forms.submission.edit"]) {
    if (!await hasBusinessPermission(ctx, permission)) {
      throw new InvalidInputError(`Missing ${permission}. Review Field Technician permissions in Access.`);
    }
  }
  return row.display_name;
}
