import { TABLES } from "./contracts";
import { queryAll, queryOne } from "./db";
import { getUserPermissionGroups } from "./permission-groups";

// Evaluate the same assignee and self-approval constraints as My Work and
// approval.decide. A provider call never grants access to the destination.
export async function subscribedReviewers(workspaceId: string, itemId: string, principalId?: string) {
  const item = await queryOne<{ assignee_id: string; assignee_type: string; candidate_rule_json: string | null }>(
    `SELECT assignee_id, assignee_type, candidate_rule_json FROM ${TABLES.workItems}
      WHERE workspace_id = ? AND id = ? AND kind = 'approval' AND status IN ('ready','active')`, [workspaceId, itemId],
  );
  if (!item?.assignee_id) return [];
  const rule = JSON.parse(item.candidate_rule_json ?? "{}");
  const members = await queryAll<{ id: string; role: string; user_id: string }>(
    `SELECT DISTINCT m.id, m.role, m.user_id FROM ${TABLES.workspaceMemberships} m
      JOIN ${TABLES.pushSubscriptions} s ON s.workspace_id = m.workspace_id AND s.principal_id = m.id
        AND s.principal_type = 'workspace_membership' AND s.status = 'active'
      WHERE m.workspace_id = ? AND m.status = 'active' AND m.role != 'viewer' AND (? IS NULL OR m.id = ?)`,
    [workspaceId, principalId ?? null, principalId ?? null],
  );
  const ids: string[] = [];
  for (const member of members) {
    const groups = await getUserPermissionGroups(workspaceId, member.user_id);
    const eligible = item.assignee_type === "permission_group"
      ? groups.some(group => group.groupKey === item.assignee_id || group.groupId === item.assignee_id)
      : item.assignee_type === "user" && item.assignee_id === member.user_id && rule?.policy?.allowSelfApproval === true;
    if (eligible && (member.role === "admin" || groups.some(group =>
      group.permissions.includes("*") || group.permissions.includes("workflow.approval.decide")))) ids.push(member.id);
  }
  return ids;
}

/** A queued return may outlive the permission that allowed the recipient to act. */
export async function canActOnReturnedTask(workspaceId: string, itemId: string, membershipId: string) {
  const assignee = await queryOne<{ role: string; user_id: string; subject_type: string | null }>(
    `SELECT m.role, m.user_id, i.subject_type FROM ${TABLES.workItems} i
       JOIN ${TABLES.workspaceMemberships} m ON m.workspace_id = i.workspace_id AND m.user_id = i.assignee_id
      WHERE i.workspace_id = ? AND i.id = ? AND i.assignee_type = 'user'
        AND m.id = ? AND m.status = 'active' AND m.role != 'viewer'`,
    [workspaceId, itemId, membershipId],
  );
  if (!assignee) return false;
  if (assignee.role === "admin") return true;
  const groups = await getUserPermissionGroups(workspaceId, assignee.user_id);
  const has = (permission: string) => groups.some(group =>
    group.permissions.includes("*") || group.permissions.includes(permission));
  return assignee.subject_type === "service_visit"
    ? has("visit.execute") && has("forms.submission.submit")
    : has("workflow.work_item.act");
}
