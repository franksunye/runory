import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionPlanSchema } from "@runory/contracts";
import { expect, it, vi } from "vitest";
import { createRequestContext } from "./context";
import { TABLES } from "./contracts";
import { createDatabaseBackup, restoreDatabaseBackup, verifyDatabaseBackup } from "./database-backup";
import { db, genId, queryOne } from "./db";
import { applyExtension, getExtensionVersions } from "./extension";
import { applyFieldStarter, fieldReadiness, planFieldStarter } from "./field-starter";
import { createVisit, triageWorkOrder } from "./fsm-commands";
import { createRecord, createWorkspace, getFields, getRecords } from "./metadata";
import { getPushPreferences, updatePushPreferences } from "./push-preferences";
import { configureDispatch } from "./technician-commands";

function disconnect() {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
}

async function prepareWorkspace(fieldKey: string, globalEnabled: boolean) {
  const externalId = genId("owner");
  const { id: ws } = await createWorkspace("Repairs", undefined, { externalId, displayName: "Owner" });
  const membership = await queryOne<{ id: string; user_id: string }>(
    `SELECT m.id, m.user_id FROM ${TABLES.workspaceMemberships} m
     JOIN ${TABLES.users} u ON m.user_id=u.id WHERE m.workspace_id=? AND u.external_id=?`, [ws, externalId]);
  if (!membership) throw new Error("Missing workspace owner");
  const actor = { type: "user" as const, id: membership.user_id };
  const ctx = createRequestContext({ workspaceId: ws, workspaceRole: "admin",
    principal: { userId: actor.id, authMethod: "session", displayName: "Owner", email: null } });
  const { template } = await planFieldStarter(ctx);
  const apply = () => applyFieldStarter(ctx, template.id, template.version);
  await apply();
  const version = await applyExtension(ws, extensionPlanSchema.parse({
    name: fieldKey, targetModules: ["runory.work-order"],
    customFields: [{ targetObject: "work_order", fieldKey, label: fieldKey, type: "text",
      ownership: "workspace_extension", ui: { slot: "work_order.form.basic_fields.after" } }],
  }), actor.id);
  const preferences = await updatePushPreferences(ws, "workspace_membership", membership.id, { globalEnabled });
  const mapping = await configureDispatch(ws, actor, "self");
  const order = await createRecord(ws, "work_order", { title: "Repair", [fieldKey]: "Saved " + fieldKey });
  await triageWorkOrder(ws, order.id, actor, 1);
  const book = () => createVisit(ws, order.id, actor, 2, { technicianId: mapping.aggregate.id,
    scheduledStart: "2030-06-01T09:00:00Z", scheduledEnd: "2030-06-01T10:00:00Z" }, "booking");
  const receipt = await book();
  const ready = await fieldReadiness(ctx);
  expect(ready.ready).toBe(true);
  const visits = await getRecords(ws, "service_visit");
  expect(visits).toHaveLength(1);

  // The same command key must still resolve to the original receipt after a cold restart.
  return async (otherKey: string) => {
    expect(await fieldReadiness(ctx)).toEqual(ready);
    expect(await apply()).toEqual(ready);
    expect(await getExtensionVersions(ws, version.extensionId)).toEqual([version]);
    const keys = (await getFields(ws, "work_order")).map(field => field.fieldKey);
    expect(keys).toContain(fieldKey);
    expect(keys).not.toContain(otherKey);
    expect(await getRecords(ws, "work_order")).toMatchObject([{ id: order.id, [fieldKey]: "Saved " + fieldKey }]);
    expect(await getPushPreferences(ws, "workspace_membership", membership.id)).toEqual(preferences);
    expect(await book()).toEqual(receipt);
    expect(await getRecords(ws, "service_visit")).toEqual(visits);
  };
}

it("preserves workspace-specific fields, preferences and dispatch receipts across restore and starter reapplication", async () => {
  const dir = mkdtempSync(join(tmpdir(), "runory-starter-recovery-"));
  try {
    disconnect();
    vi.stubEnv("LIBSQL_AUTH_TOKEN", undefined);
    vi.stubEnv("LIBSQL_URL", "file:" + join(dir, "source.db"));
    const first = await prepareWorkspace("owner_reference", false);
    const second = await prepareWorkspace("access_notes", true);
    const backup = await createDatabaseBackup(db);
    disconnect();
    vi.stubEnv("LIBSQL_URL", "file:" + join(dir, "restored.db"));
    await restoreDatabaseBackup(db, backup);
    disconnect();
    await verifyDatabaseBackup(db, backup);
    await first("access_notes");
    await second("owner_reference");
  } finally {
    disconnect();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});
