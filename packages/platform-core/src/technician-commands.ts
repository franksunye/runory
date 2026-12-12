import { TABLES, businessTable } from "./contracts";
import { genId, now, queryAll, queryOne, runWithDatabaseTransaction } from "./db";
import { ConflictError, InvalidInputError, NotFoundError } from "./context";
import { executeCommand, checkOptimisticLock, type CommandActor } from "./command-runtime";
import { dispatchMember } from "./dispatch-member";

interface Technician {
  id: string; name: string; user_id: string | null; resource_id: string | null; aggregate_version: number;
}

export async function configureDispatch(
  workspaceId: string, actor: CommandActor, commandId: string,
  userId = actor.id, existing?: { id: string; expectedVersion: number },
) {
  if (!commandId?.trim() || typeof userId !== "string" || !userId.trim()
    || (existing && (!existing.id || !Number.isSafeInteger(existing.expectedVersion) || existing.expectedVersion < 1))) {
    throw new InvalidInputError("Provide an idempotency key, member and current mapping version for edits.");
  }
  const { commandType } = existing ? { commandType: "technician.configure_dispatch" } : { commandType: "technician.create_dispatchable" };
  const ts = now();
  const id = existing?.id ?? genId("tech");
  const expectedVersion = existing?.expectedVersion ?? null;
  return runWithDatabaseTransaction(() => executeCommand({
    workspaceId, actor, commandId, commandType, aggregateType: "technician", aggregateId: id,
    expectedVersion, occurredAt: ts, input: { actor, commandType, userId, existing },
  }, async () => {
    const displayName = await dispatchMember(workspaceId, userId);
    const table = businessTable("technician");
    const before = existing ? await queryOne<Technician>(
      `SELECT * FROM ${table} WHERE workspace_id=? AND id=?`, [workspaceId, id]) : undefined;
    if (existing && !before) throw new NotFoundError("Technician not found.");
    if (before) checkOptimisticLock(before.aggregate_version, expectedVersion);

    const resources = await queryAll<{ id: string; active: number }>(
      `SELECT id, active FROM ${TABLES.resources} WHERE workspace_id=? AND user_id=? AND resource_type='technician'`,
      [workspaceId, userId]);
    const resource = resources[0];
    if ((before?.user_id && before.user_id !== userId) || resources.length > 1
      || (resource && !resource.active) || (before?.resource_id && before.resource_id !== resource?.id)) {
      throw new ConflictError("Review conflicting or inactive resource links before configuring dispatch.");
    }
    const resourceId = resource?.id ?? genId("res");
    const other = await queryOne<{ id: string }>(
      `SELECT id FROM ${table} WHERE workspace_id=? AND (user_id=? OR resource_id=?) AND id<>?`,
      [workspaceId, userId, resourceId, id]);
    if (other) throw new ConflictError("This member already has a technician. Refresh and configure the existing record.");
    const name = before?.name ?? displayName;
    const version = before ? before.aggregate_version + Number(before.resource_id !== resourceId || before.user_id !== userId) : 1;
    const aggregate = { id, name, user_id: userId, resource_id: resourceId, aggregate_version: version };
    return {
      aggregate, newVersion: version,
      statements: [before ? {
        sql: `UPDATE ${table} SET user_id=?, resource_id=?, aggregate_version=?, updated_at=?
          WHERE workspace_id=? AND id=? AND aggregate_version=? AND user_id IS ? AND resource_id IS ?`,
        args: [userId, resourceId, version, ts, workspaceId, id, expectedVersion, before.user_id, before.resource_id],
        expectedRowsAffected: 1,
      } : {
        sql: `INSERT INTO ${table} (id,workspace_id,name,user_id,resource_id,aggregate_version,created_at,updated_at)
          VALUES (?,?,?,?,?,1,?,?)`,
        args: [id, workspaceId, name, userId, resourceId, ts, ts], expectedRowsAffected: 1,
      }],
      effectInputs: { "fsm.ensure_resource": { id: resourceId, name, userId, create: !resource } },
      events: [{ aggregateType: "technician", aggregateId: id, eventType: "technician.dispatch_configured", payload: aggregate }],
      audit: { action: commandType, entityType: "technician", entityId: id, before: before ? { ...before } : null, after: aggregate },
    };
  }));
}
