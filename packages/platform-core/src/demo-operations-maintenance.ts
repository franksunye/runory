/** Bounded first-entry maintenance for the explicitly isolated synthetic Demo.
 * This module opens no application runtime until raw project/identity/receipt
 * checks pass. Schema preparation belongs to the backed-up build, never login. */
import { createClient } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { getDatabaseConnectionConfig } from "./database-connection-config";
import { DEMO_OPERATIONS_VERSION, DemoShowcaseError, readReadyDemoIdentity } from "./demo-showcase-provision";
import { getDemoSessionMetadata, isDemoDeploymentConfigured } from "./demo-session";
import type { DemoFixtureIdentity } from "./demo-provision";

type Environment = Record<string, string | undefined>;
export const DEMO_OPERATING_TABLE = "runory_demo_operating_window";
/** Private Demo provenance. Never exposed as a business object or write API. */
export const DEMO_IMPORT_TABLE = "runory_demo_import_history";
export const DEMO_BUSINESS_TIMEZONE = "Asia/Shanghai";
export const DEMO_OPERATING_LEASE_MS = 5 * 60_000;
export type DemoOperatingIdentity = DemoFixtureIdentity & { operatingDate: string; operatingLease: string };
export type DemoOperatingRefresh = { status: "SKIPPED" | "CURRENT" | "BUSY" | "REFRESHED"; operatingDate?: string; addedVisits?: number };

export function demoBusinessDate(now = Date.now()): string {
  return new Date(now + 8 * 60 * 60_000).toISOString().slice(0, 10);
}

/** One successful batch per business day. Missing months are never replayed. */
export async function refreshDemoOperatingWindow(env: Environment = process.env): Promise<DemoOperatingRefresh> {
  if (env.RUNORY_DEMO_ENABLED !== "true" || env.RUNORY_DEMO_SHOWCASE_VERSION !== DEMO_OPERATIONS_VERSION) return { status: "SKIPPED" };
  if (!isDemoDeploymentConfigured(env)) throw new DemoShowcaseError("CONFIGURATION");
  let config: ReturnType<typeof getDatabaseConnectionConfig>;
  try { config = getDatabaseConnectionConfig(env); } catch { throw new DemoShowcaseError("CONFIGURATION"); }
  if (!config || (config.isRemote && (!config.authToken || env.RUNORY_RELEASE_BACKUP_REQUIRED !== "1"))) throw new DemoShowcaseError("CONFIGURATION");
  try { await getDemoSessionMetadata(env); } catch { throw new DemoShowcaseError("INSTANCE_MISMATCH"); }
  const client = createClient({ url: config.url, ...(config.authToken ? { authToken: config.authToken } : {}) });
  const lease = randomUUID();
  let acquired: DemoOperatingIdentity | undefined;
  try {
    const tx = await client.transaction("write");
    try {
      const identity = await readReadyDemoIdentity(tx, env);
      const tables = (await tx.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('runory_demo_showcase','${DEMO_OPERATING_TABLE}','runory_demo_showcase_records','${DEMO_IMPORT_TABLE}')`)).rows;
      if (tables.length !== 4) { await tx.commit(); return { status: "SKIPPED" }; }
      const ready = (await tx.execute({ sql: "SELECT status,lease FROM runory_demo_showcase WHERE version=? AND instance_id=? AND workspace_id=?", args: [DEMO_OPERATIONS_VERSION, identity.instanceId, identity.workspaceId] })).rows[0];
      if (ready?.status !== "ready" || ready.lease) { await tx.commit(); return { status: "SKIPPED" }; }
      const rows = (await tx.execute(`SELECT * FROM ${DEMO_OPERATING_TABLE} LIMIT 2`)).rows;
      const state = rows[0];
      if (rows.length !== 1 || state.version !== DEMO_OPERATIONS_VERSION || state.instance_id !== identity.instanceId
        || state.workspace_id !== identity.workspaceId || state.business_timezone !== DEMO_BUSINESS_TIMEZONE) throw new DemoShowcaseError("INSTANCE_MISMATCH");
      const date = demoBusinessDate();
      if (state.last_completed_date === date) { await tx.commit(); return { status: "CURRENT", operatingDate: date }; }
      if (state.lease && Number(state.lease_expires_at) > Date.now()) { await tx.commit(); return { status: "BUSY", ...(typeof state.last_completed_date === "string" ? { operatingDate: state.last_completed_date } : {}) }; }
      const updated = await tx.execute({ sql: `UPDATE ${DEMO_OPERATING_TABLE} SET lease=?,lease_expires_at=?,target_date=?,last_attempted_at=?,last_error_code=NULL
        WHERE version=? AND instance_id=? AND workspace_id=? AND (lease IS NULL OR lease='' OR lease_expires_at<=?)`,
        args: [lease, Date.now() + DEMO_OPERATING_LEASE_MS, date, new Date().toISOString(), DEMO_OPERATIONS_VERSION, identity.instanceId, identity.workspaceId, Date.now()] });
      if (updated.rowsAffected !== 1) throw new DemoShowcaseError("BUSY");
      acquired = { ...identity, operatingDate: date, operatingLease: lease };
      await tx.commit();
    } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
    finally { tx.close(); }
    const { appendDemoOperatingDay } = await import("./demo-showcase-operations");
    const addedVisits = await appendDemoOperatingDay(acquired!);
    const txFinish = await client.transaction("write");
    try {
      await readReadyDemoIdentity(txFinish, env);
      const updated = await txFinish.execute({ sql: `UPDATE ${DEMO_OPERATING_TABLE} SET last_completed_date=?,lease=NULL,lease_expires_at=NULL,target_date=NULL,completed_at=?,last_added_visits=?,last_error_code=NULL
        WHERE version=? AND instance_id=? AND workspace_id=? AND lease=? AND target_date=? AND lease_expires_at>?`,
        args: [acquired!.operatingDate, new Date().toISOString(), addedVisits, DEMO_OPERATIONS_VERSION, acquired!.instanceId, acquired!.workspaceId, lease, acquired!.operatingDate, Date.now()] });
      if (updated.rowsAffected !== 1) throw new DemoShowcaseError("BUSY");
      await txFinish.commit();
    } catch (error) { await txFinish.rollback().catch(() => undefined); throw error; }
    finally { txFinish.close(); }
    return { status: "REFRESHED", operatingDate: acquired!.operatingDate, addedVisits };
  } catch (error) {
    if (acquired) await client.execute({ sql: `UPDATE ${DEMO_OPERATING_TABLE} SET lease=NULL,lease_expires_at=NULL,target_date=NULL,last_error_code=?
      WHERE version=? AND instance_id=? AND workspace_id=? AND lease=?`, args: [error instanceof DemoShowcaseError ? error.code : "FAILED", DEMO_OPERATIONS_VERSION, acquired.instanceId, acquired.workspaceId, lease] }).catch(() => undefined);
    if (error instanceof DemoShowcaseError) throw error;
    throw new DemoShowcaseError("FAILED");
  } finally { client.close(); }
}
