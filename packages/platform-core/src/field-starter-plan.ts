import { satisfies } from "semver";
import { PLATFORM_VERSION } from "./catalog-compatibility";
import { ConflictError } from "./context";
import { TABLES } from "./contracts";
import { queryOne } from "./db";
import { loadInstalledModuleManifest, loadModuleManifest, loadPackManifest, loadTemplateManifest, topologicalSort } from "./installer";
import { getInstalledPacks, getInstallations, getObjects } from "./metadata";
import { starterLayout } from "./starter-layout";

const templateId = "small-business-field-service";
const widgetKeys: Record<string, string> = {
  open_work_orders: "open_work_orders_metric", today_schedule: "today_schedule_list", recent_activity: "business_activity_feed",
};

export function officialPlan() {
  let template, pack;
  try {
    template = loadTemplateManifest(templateId);
    pack = loadPackManifest("fsm-pack");
  } catch {
    throw new ConflictError("Restore the official small-business-field-service template and fsm-pack manifests.");
  }
  if (template.id !== templateId || pack.id !== "fsm-pack" || template.version !== "1.0.0" || pack.version !== "1.2.0" || pack.defaultTemplate !== template.id ||
      template.homepage?.layout !== "fsm_overview") throw new ConflictError("Review the field service starter version.");
  return { template, pack, widgets: template.homepage.widgets.map(key => widgetKeys[key] ?? key) };
}

function rangeFor(specs: string[] | undefined, id: string) {
  return specs?.find(spec => spec.startsWith(id + ":"))?.slice(id.length + 1);
}

const firstJob = ["technician.create_dispatchable", "technician.configure_dispatch", "work_order.triage", "work_order.create_visit"];

// Resolve only the server's official starter. Never interpret a caller's
// module ID or version as a catalog path. The Pack is the installation
// boundary, so an undeclared dependency must block the whole operation.
export async function reviewFieldStarter(workspaceId: string) {
  const { template, pack, widgets } = officialPlan();
  // This preview must never trigger the legacy slug repair in getWorkspace.
  const workspace = await queryOne<{ name: string; template_id: string | null }>(
    `SELECT name, template_id FROM ${TABLES.workspaces} WHERE id=?`, [workspaceId]);
  if (!workspace) throw new ConflictError("Select an existing workspace.");
  const applied = await starterLayout(workspaceId);
  const installed = await getInstallations(workspaceId);
  const objects = new Map((await getObjects(workspaceId)).map(item => [item.objectKey, item]));
  const current = (await getInstalledPacks(workspaceId)).find(p => p.packId === pack.id);
  const blockers: string[] = [];
  if ((workspace.template_id && workspace.template_id !== template.id) ||
      (applied && (applied.id !== template.id || applied.version !== template.version))) {
    blockers.push("Review the existing workspace template before applying this starter.");
  }
  const packRange = rangeFor(template.compatiblePacks, pack.id);
  if (!packRange || !satisfies(pack.version, packRange) || !satisfies(PLATFORM_VERSION, pack.coreCompatibility)) {
    blockers.push("Install a compatible release of " + pack.id + " and its template.");
  }
  if (current && (!satisfies(current.packVersion, "<=" + pack.version) || !packRange || !satisfies(current.packVersion, packRange))) {
    blockers.push("Review installed " + pack.id + "@" + current.packVersion + " before changing Pack versions.");
  }
  const selected = pack.modules.flatMap(spec => {
    const [id, range] = spec.split(":");
    const prior = installed.find(m => m.moduleId === id);
    const templateRange = rangeFor(template.compatibleModules, id);
    const version = prior?.moduleVersion;
    if (prior && (prior.status !== "installed" || !satisfies(prior.moduleVersion, range))) {
      blockers.push("Upgrade or repair " + id + " to " + range + " before applying this starter.");
      return [];
    }
    try {
      // installModule checks the current catalog before considering reuse.
      // Retired modules are skipped even when a matching installation exists.
      const catalog = loadModuleManifest(id);
      const manifest = version ? loadInstalledModuleManifest(id, version) : catalog;
      if (catalog.status === "retired" || manifest.status === "retired") {
        blockers.push(id + " is retired. Review the Field Service starter release before applying it.");
        return [];
      }
      if (manifest.id !== id || (version && version !== manifest.version) || !satisfies(manifest.version, range) ||
          !templateRange || !satisfies(manifest.version, templateRange) || !satisfies(PLATFORM_VERSION, manifest.coreCompatibility)) {
        blockers.push("Review compatibility for " + spec + " with the template and platform.");
      }
      for (const object of manifest.objects) {
        const existing = objects.get(object.key);
        if ((prior && !existing) || (existing && existing.moduleId !== id)) {
          blockers.push("Review ownership of " + object.key + " in " + id + ".");
        }
      }
      return [{
        id, version: manifest.version, packRange: range, templateRange, coreCompatibility: manifest.coreCompatibility,
        action: prior ? "reuse" : "install", dependencies: manifest.dependencies ?? [],
        objects: manifest.objects.map(object => object.key),
        commands: (manifest.domain?.commands ?? []).filter(command => firstJob.includes(command.key))
          .map(({ key, permission }) => ({ key, permission })),
      }];
    } catch {
      blockers.push("Restore the official manifest for " + id + "@" + (version ?? range) + ".");
      return [];
    }
  });
  for (const item of selected) {
    for (const dependency of item.dependencies) {
      if (!selected.some(candidate => candidate.id === dependency)) {
        blockers.push("Resolve missing dependency " + dependency + " for " + item.id + ".");
      }
    }
  }
  for (const command of firstJob) {
    if (!selected.some(item => item.commands.some(c => c.key === command))) {
      blockers.push("Review the module providing " + command + ".");
    }
  }
  let modules = selected;
  try { modules = topologicalSort(selected); }
  catch { blockers.push("Repair the circular or duplicate module dependencies in the official Pack."); }

  return { workspace, plan: {
    workspaceId, platformVersion: PLATFORM_VERSION, ownership: "official_catalog",
    template: { id: template.id, version: template.version, navigation: template.navigation, widgets,
      applied: applied ? { id: applied.id, version: applied.version } : null },
    pack: { id: pack.id, version: pack.version, templateRange: packRange, coreCompatibility: pack.coreCompatibility,
      installedVersion: current?.packVersion ?? null, includeDemoData: false,
      action: !current ? "install" : current.packVersion === pack.version ? "reconcile" : "change_version",
      forms: pack.formContributions?.map(({ key, formKey }) => ({ key, formKey })),
      permissionGroups: pack.permissionGroups?.map(({ key, permissions }) => ({ key, permissions })) },
    modules, applyRequires: { role: "admin", apiKeyScopes: ["workspace:read", "extensions:manage"] },
    limits: [
      "No member invitations, role grants, technician links or business records.",
      "Review workspace extensions separately before applying them.",
      "Verify installed commands, completion bindings and dispatch readiness after apply.",
    ],
    blockers, canApply: blockers.length === 0,
  } };
}
