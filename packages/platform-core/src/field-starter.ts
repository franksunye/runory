import { satisfies } from "semver";
import { requireApiKeyScope } from "./api-keys";
import { requireWorkspaceAccess } from "./authorization";
import { writeAuditEvent } from "./audit-service";
import { resolveWorkspaceCommandPlan } from "./command-contracts";
import { ConflictError, InvalidInputError, requirePrincipal, type RequestContext } from "./context";
import { businessTable, TABLES } from "./contracts";
import { resolvePackDefaultLayout } from "./dashboard";
import { execute, now, queryAll, runWithDatabaseTransaction } from "./db";
import { dispatchMember } from "./dispatch-member";
import { loadPackManifest, loadTemplateManifest } from "./installer";
import { getInstalledPacks, getInstallations, getWorkspace } from "./metadata";
import { provisionWorkspace } from "./provisioning";
import { starterLayout } from "./starter-layout";

const templateId = "small-business-field-service";
const widgetKeys: Record<string, string> = {
  open_work_orders: "open_work_orders_metric", today_schedule: "today_schedule_list", recent_activity: "business_activity_feed",
};

function officialPlan() {
  const template = loadTemplateManifest(templateId);
  const pack = loadPackManifest("fsm-pack");
  if (template.version !== "1.0.0" || pack.version !== "1.2.0" || pack.defaultTemplate !== template.id ||
      template.homepage?.layout !== "fsm_overview") throw new ConflictError("Review the field service starter version.");
  return { template, pack, widgets: template.homepage.widgets.map(key => widgetKeys[key] ?? key) };
}

export async function fieldReadiness(ctx: RequestContext) {
  requireWorkspaceAccess(ctx, "admin");
  const workspaceId = ctx.workspaceId!;
  const { userId } = requirePrincipal(ctx);
  requireApiKeyScope(requirePrincipal(ctx), "workspace:read", workspaceId);
  const { template, pack, widgets } = officialPlan();
  const applied = await starterLayout(workspaceId);
  const installation = (await getInstalledPacks(workspaceId)).find(p => p.packId === pack.id);
  const modules = await getInstallations(workspaceId);
  const missing = pack.modules.filter(spec => {
    const [id, range] = spec.split(":");
    return !modules.some(m => m.moduleId === id && m.status === "installed" && satisfies(m.moduleVersion, range));
  });
  const blockers: string[] = [];
  if (applied?.id !== template.id || applied.version !== template.version || installation?.packVersion !== pack.version) {
    blockers.push("Apply the Field Service starter to this workspace.");
  }
  if (missing.length) blockers.push("Install or upgrade: " + missing.join(", "));
  if (installation && !missing.length) {
    const layout = await resolvePackDefaultLayout(workspaceId);
    if (!widgets.every(key => layout.some(zone => zone.widgets.some(w => w.widget === key)))) {
      blockers.push("Review the Field Service dashboard configuration.");
    }
    for (const key of ["technician.create_dispatchable", "technician.configure_dispatch", "work_order.triage", "work_order.create_visit"]) {
      try { await resolveWorkspaceCommandPlan(workspaceId, key); }
      catch { blockers.push("Repair the installed command: " + key); }
    }
  }
  const forms = await queryAll<{ binding: string; form: string; version: number; versionId: string }>(
    `SELECT b.id AS binding, d.form_key AS form, v.version_number AS version, v.id AS versionId
     FROM ${TABLES.formBindings} b JOIN ${TABLES.formDefinitions} d
       ON d.workspace_id=b.workspace_id AND d.id=b.form_definition_id
     JOIN ${TABLES.formDefinitionVersions} v
       ON v.workspace_id=d.workspace_id AND v.form_definition_id=d.id AND v.id=d.active_version_id
     WHERE b.workspace_id=? AND b.active=1 AND d.status='active' AND b.usage_type='service_deliverable'
       AND b.usage_key='service_visit_completion' AND b.requirement_policy='required'`, [workspaceId]);
  if (!forms.length) blockers.push("Publish and bind a required Visit completion form.");
  const technicians = missing.length ? [] : await queryAll<{
    id: string; name: string; user_id: string | null; resource_id: string | null; aggregate_version: number;
    active: number; member: string | null;
  }>(`SELECT t.id,t.name,t.user_id,t.resource_id,t.aggregate_version,r.active,r.user_id AS member
      FROM ${businessTable("technician")} t LEFT JOIN ${TABLES.resources} r
      ON r.id=t.resource_id AND r.workspace_id=t.workspace_id AND r.resource_type='technician'
      WHERE t.workspace_id=?`, [workspaceId]);
  const mappings = await Promise.all(technicians.map(async t => {
    let issue: string | null = null;
    if (!t.active || !t.member || t.member !== t.user_id) issue = "Check the active member and resource link.";
    else if (technicians.some(other => other.id !== t.id &&
      (other.user_id === t.user_id || other.resource_id === t.resource_id))) issue = "Review duplicate technician links.";
    else {
      try { await dispatchMember(workspaceId, t.member); }
      catch (error) {
        if (!(error instanceof InvalidInputError)) throw error;
        issue = error.message;
      }
    }
    return { ...t, self: t.user_id === userId, issue };
  }));
  const configured = blockers.length === 0;
  if (!mappings.some(t => !t.issue)) blockers.push("Set up a technician with field access.");
  return { applied, packVersion: installation?.packVersion, forms, mappings, configured, blockers, ready: !blockers.length };
}

export async function applyFieldStarter(ctx: RequestContext, id: string, version: string) {
  requireWorkspaceAccess(ctx, "admin");
  const actor = requirePrincipal(ctx);
  // Applying returns the same member/record read-back as readiness. Check
  // both scopes before any provisioning writes, including on retries.
  requireApiKeyScope(actor, "extensions:manage", ctx.workspaceId!);
  requireApiKeyScope(actor, "workspace:read", ctx.workspaceId!);
  const workspaceId = ctx.workspaceId!;
  const { template, pack, widgets } = officialPlan();
  if (id !== template.id || version !== template.version) throw new InvalidInputError("Unsupported starter or version.");
  const workspace = await getWorkspace(workspaceId);
  if (!workspace || (workspace.template_id && workspace.template_id !== id)) throw new ConflictError("Review the existing workspace template.");
  const installed = await getInstallations(workspaceId);
  for (const spec of pack.modules) {
    const [moduleId, range] = spec.split(":");
    const prior = installed.find(m => m.moduleId === moduleId);
    if (prior && !satisfies(prior.moduleVersion, range)) throw new ConflictError("Upgrade " + moduleId + " before applying this starter.");
  }
  const result = await provisionWorkspace({
    workspaceName: workspace.name, templateId: id, packs: [{ packId: pack.id, includeDemoData: false }], extensions: [],
  }, { externalId: actor.userId, displayName: actor.displayName }, { existingWorkspaceId: workspaceId });
  if (result.status !== "success") throw new ConflictError("Retry setup in this workspace. Failed: " +
    result.steps.filter(s => s.status === "failed").map(s => s.step).join(", "));
  await runWithDatabaseTransaction(async () => {
    const applied = await starterLayout(workspaceId);
    if (applied) {
      if (applied.id !== id || applied.version !== version) throw new ConflictError("Review the existing starter.");
      return;
    }
    await execute(`UPDATE ${TABLES.workspaces} SET template_id=?, updated_at=? WHERE id=? AND (template_id IS NULL OR template_id=?)`,
      [id, now(), workspaceId, id]);
    await execute(`INSERT INTO ${TABLES.starterApplications}
      (workspace_id,template_id,template_version,navigation_json,widgets_json,applied_by,applied_at) VALUES (?,?,?,?,?,?,?)`,
      [workspaceId, id, version, JSON.stringify(template.navigation), JSON.stringify(widgets), actor.userId, now()]);
    await writeAuditEvent({ workspaceId, actorType: actor.authMethod === "api_key" ? "api_key" : "user",
      actorId: actor.userId, action: "workspace.apply_starter", entityType: "workspace", entityId: workspaceId,
      after: { id, version, packVersion: pack.version }, requestId: ctx.requestId });
  });
  return fieldReadiness(ctx);
}
