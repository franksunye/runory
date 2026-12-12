import { beforeAll, expect, it, vi } from "vitest";
import { runMigrations } from "./migrations";
import { createWorkspace, createRecord, updateRecord, getRecords } from "./metadata";
import { TABLES, businessTable } from "./contracts";
import { execute, genId, queryOne, queryAll } from "./db";
import { configureDispatch } from "./technician-commands";
import { triageWorkOrder, createVisit } from "./fsm-commands";
import { applyFieldStarter, fieldReadiness, planFieldStarter } from "./field-starter";
import { createRequestContext } from "./context";
import * as installer from "./installer";

const { installPack } = installer;

beforeAll(async () => { await runMigrations(); });
async function owner() {
  const externalId = genId("owner");
  const { id } = await createWorkspace("Repairs", undefined, { externalId, displayName: "Alex" });
  const user = await queryOne<{ id: string }>(`SELECT id FROM ${TABLES.users} WHERE external_id=?`, [externalId]);
  return { ws: id, actor: { type: "user" as const, id: user!.id } };
}
it("dispatches the first repair to the owner without demo records or an invitation", async () => {
  const { ws, actor } = await owner();
  const ctx = createRequestContext({ workspaceId: ws, workspaceRole: "admin",
    principal: { userId: actor.id, authMethod: "session", displayName: "Alex", email: null } });
  const apply = () => applyFieldStarter(ctx, "small-business-field-service", "1.0.0");
  await expect(applyFieldStarter(ctx, "other", "1.0.0")).rejects.toThrow(/Unsupported/);
  const initial = await apply();
  expect(initial.blockers).toEqual(["Set up a technician with field access."]);
  expect((await apply()).forms).toEqual(initial.forms);
  expect(await getRecords(ws, "company")).toHaveLength(0);
  expect(await getRecords(ws, "technician")).toHaveLength(0);
  const [setup, retry] = await Promise.all([configureDispatch(ws, actor, "owner"), configureDispatch(ws, actor, "owner")]);
  expect(retry).toEqual(setup);
  expect(await configureDispatch(ws, actor, "owner")).toEqual(setup);
  const { id: technicianId, resource_id } = setup.aggregate;
  expect((await configureDispatch(ws, actor, "reuse", actor.id, { id: technicianId, expectedVersion: 1 })).aggregate.resource_id).toBe(resource_id);
  expect((await fieldReadiness(ctx)).ready).toBe(true);
  const company = await createRecord(ws, "company", { name: "Test customer" });
  const site = await createRecord(ws, "service_site", { name: "Main", company_id: company.id, address: "1 Main St" });
  const order = await createRecord(ws, "work_order", { title: "Leak", company_id: company.id, service_site_id: site.id });
  await triageWorkOrder(ws, order.id, actor, 1);
  const plan = { technicianId, scheduledStart: "2030-06-01T09:00:00Z", scheduledEnd: "2030-06-01T10:00:00Z" };
  const visit = await createVisit(ws, order.id, actor, 2, plan, "first");
  expect(await createVisit(ws, order.id, actor, 2, plan, "first")).toEqual(visit);
  expect(await getRecords(ws, "service_visit")).toHaveLength(1);
  for (const table of [TABLES.assignments, TABLES.scheduleEntries]) {
    expect(await queryAll(`SELECT resource_id FROM ${table} WHERE workspace_id=?`, [ws])).toEqual([{ resource_id }]);
  }
  expect(await queryAll(`SELECT id FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=?`, [ws])).toHaveLength(1);
  await execute(`UPDATE ${TABLES.workspaceMemberships} SET role='viewer' WHERE workspace_id=? AND user_id=?`, [ws, actor.id]);
  expect((await fieldReadiness(ctx)).ready).toBe(false);
  await expect(configureDispatch(ws, actor, "revoked")).rejects.toThrow(/PERMISSION_DENIED/);
});

it("guards mappings, version and tenant and rolls back a failed resource write", async () => {
  const { ws, actor } = await owner();
  await installPack(ws, "fsm-pack");
  const other = await owner();
  await expect(configureDispatch(ws, actor, "wrong", other.actor.id)).rejects.toThrow(/active workspace member/);
  await expect(createRecord(ws, "technician", { name: "A", user_id: actor.id })).rejects.toThrow(/GOVERNED/);
  const { id } = await createRecord(ws, "technician", { name: "A" });
  await updateRecord(ws, "technician", id, { name: "B" });
  await expect(updateRecord(ws, "technician", id, { resource_id: "bad" })).rejects.toThrow(/GOVERNED/);
  const edit = (version: number) => configureDispatch(ws, actor, "link", actor.id, { id, expectedVersion: version });
  await expect(edit(2)).rejects.toThrow(/VERSION_CONFLICT/);
  await execute(`CREATE TRIGGER fail_link BEFORE INSERT ON ${TABLES.resources} BEGIN SELECT RAISE(ABORT,'resource failure'); END`);
  try { await expect(edit(1)).rejects.toThrow(); } finally { await execute("DROP TRIGGER fail_link"); }
  expect(await queryOne(`SELECT resource_id FROM ${businessTable("technician")} WHERE id=?`, [id])).toEqual({ resource_id: null });
  expect((await edit(1)).newVersion).toBe(2);
  await expect(configureDispatch(ws, actor, "stale", actor.id, { id, expectedVersion: 1 })).rejects.toThrow(/VERSION_CONFLICT/);
});

it("keeps pinned profiles and current mappings independent on a shared table", async () => {
  const old = await owner();
  await installPack(old.ws, "fsm-pack");
  // Reproduce the 1.1 metadata after the platform migrated the physical table.
  await execute(`DELETE FROM ${TABLES.fieldDefinitions} WHERE workspace_id=? AND object_key='technician' AND field_key='aggregate_version'`, [old.ws]);
  await execute(`DELETE FROM ${TABLES.workspaceCommandContracts} WHERE workspace_id=? AND source_id='runory.technician'`, [old.ws]);
  await execute(`UPDATE ${TABLES.installations} SET module_version='1.1.0' WHERE workspace_id=? AND module_id='runory.technician'`, [old.ws]);
  const profile = await createRecord(old.ws, "technician", { name: "Legacy", user_id: old.actor.id });
  await expect(configureDispatch(old.ws, old.actor, "legacy")).rejects.toThrow();
  const current = await owner();
  await installPack(current.ws, "fsm-pack");
  const linked = await configureDispatch(current.ws, current.actor, "current");
  const resource = linked.aggregate.resource_id;
  await execute(`UPDATE ${TABLES.resources} SET timezone='America/Denver' WHERE id=?`, [resource]);
  const reuse = () => configureDispatch(current.ws, current.actor, "reuse-existing", current.actor.id,
    { id: linked.aggregate.id, expectedVersion: 1 });
  await reuse();
  expect(await queryOne(`SELECT timezone FROM ${TABLES.resources} WHERE id=?`, [resource])).toEqual({ timezone: "America/Denver" });
  await execute(`UPDATE ${TABLES.resources} SET active=0 WHERE id=?`, [resource]);
  await expect(configureDispatch(current.ws, current.actor, "inactive", current.actor.id,
    { id: linked.aggregate.id, expectedVersion: 1 })).rejects.toThrow(/inactive/);
  expect(await queryOne(`SELECT user_id,resource_id FROM ${businessTable("technician")} WHERE id=?`, [profile.id]))
    .toEqual({ user_id: old.actor.id, resource_id: null });
});

it("previews the official dependency order and rechecks compatibility before any starter write", async () => {
  const { ws, actor } = await owner();
  const ctx = createRequestContext({ workspaceId: ws, workspaceRole: "admin",
    principal: { userId: actor.id, authMethod: "session", displayName: "Alex", email: null } });
  const plan = await planFieldStarter(ctx);
  expect(plan).toMatchObject({ blockers: [], canApply: true, pack: { installedVersion: null, includeDemoData: false } });
  expect(plan.modules).toHaveLength(11);
  const seen = new Set<string>();
  for (const item of plan.modules) {
    expect(item.action).toBe("install");
    for (const dep of item.dependencies) expect(seen.has(dep)).toBe(true);
    seen.add(item.id);
  }
  expect((await fieldReadiness(ctx)).applied).toBeNull();
  expect(await planFieldStarter(ctx)).toEqual(plan);

  await installPack(ws, "fsm-pack");
  expect((await planFieldStarter(ctx)).modules.every(m => m.action === "reuse")).toBe(true);
  await execute(`UPDATE ${TABLES.installations} SET module_version='1.1.0' WHERE workspace_id=? AND module_id='runory.technician'`, [ws]);
  const blocked = await planFieldStarter(ctx);
  expect(blocked.canApply).toBe(false);
  expect(blocked.blockers.join(" ")).toContain("runory.technician");
  await expect(applyFieldStarter(ctx, plan.template.id, plan.template.version)).rejects.toThrow(/runory.technician/);
  expect((await fieldReadiness(ctx)).applied).toBeNull();
  await execute(`UPDATE ${TABLES.installations} SET module_version='1.2.0' WHERE workspace_id=? AND module_id='runory.technician'`, [ws]);
  await execute(`UPDATE ${TABLES.packInstallations} SET pack_version='1.3.0' WHERE workspace_id=?`, [ws]);
  await expect(applyFieldStarter(ctx, plan.template.id, plan.template.version)).rejects.toThrow(/fsm-pack@1.3.0/);
  await execute(`UPDATE ${TABLES.packInstallations} SET pack_version='1.2.0' WHERE workspace_id=?`, [ws]);
  await execute(`UPDATE ${TABLES.objectDefinitions} SET module_id='other' WHERE workspace_id=? AND object_key='work_order'`, [ws]);
  await expect(applyFieldStarter(ctx, plan.template.id, plan.template.version)).rejects.toThrow(/ownership of work_order/);
  await execute(`UPDATE ${TABLES.objectDefinitions} SET module_id='runory.work-order' WHERE workspace_id=? AND object_key='work_order'`, [ws]);
  expect((await applyFieldStarter(ctx, plan.template.id, plan.template.version)).configured).toBe(true);
});

it.each(["fresh", "installed", "retired snapshot"])("blocks a retired starter module before provisioning (%s)", async state => {
  const { ws, actor } = await owner();
  const ctx = createRequestContext({ workspaceId: ws, workspaceRole: "admin",
    principal: { userId: actor.id, authMethod: "session", displayName: "Alex", email: null } });
  if (state !== "fresh") await installPack(ws, "fsm-pack");
  const before = await planFieldStarter(ctx);
  expect(before.canApply).toBe(true);
  const installations = () => queryAll(`SELECT * FROM ${TABLES.installations} WHERE workspace_id=? ORDER BY module_id`, [ws]);
  const original = await installations();
  const { loadModuleManifest, loadInstalledModuleManifest } = installer;
  const retireTask = (manifest: ReturnType<typeof loadModuleManifest>) =>
    manifest.id === "runory.task" ? { ...manifest, status: "retired" } : manifest;
  const mock = state === "retired snapshot"
    ? vi.spyOn(installer, "loadInstalledModuleManifest").mockImplementation((id, version) => retireTask(loadInstalledModuleManifest(id, version)))
    : vi.spyOn(installer, "loadModuleManifest").mockImplementation(id => retireTask(loadModuleManifest(id)));
  try {
    const blocked = await planFieldStarter(ctx);
    expect(blocked.canApply).toBe(false);
    expect(blocked.blockers.join(" ")).toContain("runory.task is retired");
    expect(blocked.modules.some(m => m.id === "runory.task")).toBe(false);
    await expect(applyFieldStarter(ctx, before.template.id, before.template.version)).rejects.toThrow(/runory\.task is retired/);
    expect(await installations()).toEqual(original);
    expect((await fieldReadiness(ctx)).applied).toBeNull();
  } finally {
    mock.mockRestore();
  }
});
