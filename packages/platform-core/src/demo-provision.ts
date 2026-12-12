import { createClient, type Client } from "@libsql/client";
import { createHash, randomUUID } from "node:crypto";
import { getDatabaseConnectionConfig } from "./database-connection-config";
import {
  DEMO_MARKER_FORMAT, DEMO_MARKER_TABLE, DEMO_PROJECT_ID, DEMO_ROLE_ALIASES,
  getDemoSessionMetadata, isDemoDeploymentConfigured, type DemoRole,
} from "./demo-session";

type Environment = Record<string, string | undefined>;
export interface DemoFixtureIdentity {
  instanceId: string;
  workspaceId: string;
  organizationId: string;
  workspaceSlug: string;
  roleUsers: Record<DemoRole, string>;
  createdAt: string;
  /** Build-only fencing identity. Never persisted in role data or logged. */
  provisionLease?: string;
}

export class DemoProvisionError extends Error {
  constructor(public readonly code: "CONFIGURATION" | "NONEMPTY_DATABASE" | "INSTANCE_MISMATCH" | "BUSY" | "FAILED") {
    super(`Demo provisioning refused (${code}).`);
  }
}

/** Stable identities make interrupted initialization resumable without duplicate users. */
export function demoFixtureIdentity(instanceId: string, createdAt: string): DemoFixtureIdentity {
  const suffix = createHash("sha256").update(instanceId).digest("hex").slice(0, 20);
  return {
    instanceId, createdAt, workspaceId: `ws_demo_${suffix}`, organizationId: `org_demo_${suffix}`,
    workspaceSlug: `runory-demo-${suffix}`,
    roleUsers: Object.fromEntries(DEMO_ROLE_ALIASES.map(role => [role, `usr_demo_${suffix}_${role}`])) as Record<DemoRole, string>,
  };
}

const LEASE_MS = 15 * 60_000;

async function acquire(client: Client, env: Environment, lease: string): Promise<{
  identity: DemoFixtureIdentity; alreadyReady: boolean;
}> {
  const tx = await client.transaction("write");
  try {
    const objects = await tx.execute("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'");
    const markerExists = objects.rows.some(row => row.name === DEMO_MARKER_TABLE && row.type === "table");
    if (!markerExists && objects.rows.length) throw new DemoProvisionError("NONEMPTY_DATABASE");
    let identity = demoFixtureIdentity(env.RUNORY_DEMO_INSTANCE_ID!, new Date().toISOString());
    if (!markerExists) {
      // This is deliberately the FIRST write to an empty database. Application
      // migrations and all fixture imports happen only after this transaction.
      await tx.execute(`CREATE TABLE ${DEMO_MARKER_TABLE} (
        id INTEGER PRIMARY KEY CHECK (id = 1), format TEXT NOT NULL,
        instance_id TEXT NOT NULL, vercel_project_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL, role_users_json TEXT NOT NULL,
        created_at TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('provisioning','ready')),
        provision_lease TEXT, provision_lease_until INTEGER
      )`);
      await tx.execute({
        sql: `INSERT INTO ${DEMO_MARKER_TABLE}
          (id,format,instance_id,vercel_project_id,workspace_id,role_users_json,created_at,status,provision_lease,provision_lease_until)
          VALUES (1,?,?,?,?,?,?,'provisioning',?,?)`,
        args: [DEMO_MARKER_FORMAT, identity.instanceId, DEMO_PROJECT_ID, identity.workspaceId,
          JSON.stringify(identity.roleUsers), identity.createdAt, lease, Date.now() + LEASE_MS],
      });
      await tx.commit();
      return { identity: { ...identity, provisionLease: lease }, alreadyReady: false };
    }
    const rows = (await tx.execute(`SELECT * FROM ${DEMO_MARKER_TABLE} LIMIT 2`)).rows;
    const marker = rows[0];
    if (rows.length !== 1 || Number(marker.id) !== 1 || marker.format !== DEMO_MARKER_FORMAT
      || marker.instance_id !== identity.instanceId || marker.vercel_project_id !== DEMO_PROJECT_ID
      || marker.workspace_id !== identity.workspaceId || typeof marker.created_at !== "string"
      || !Number.isFinite(Date.parse(marker.created_at))
      || !["provisioning", "ready"].includes(String(marker.status))) throw new DemoProvisionError("INSTANCE_MISMATCH");
    let users: Record<string, unknown>;
    try { users = JSON.parse(String(marker.role_users_json)) as Record<string, unknown>; }
    catch { throw new DemoProvisionError("INSTANCE_MISMATCH"); }
    if (!users || Array.isArray(users) || Object.keys(users).length !== 4
      || !DEMO_ROLE_ALIASES.every(role => users[role] === identity.roleUsers[role])) throw new DemoProvisionError("INSTANCE_MISMATCH");
    identity = { ...identity, createdAt: marker.created_at };
    if (marker.status === "ready") {
      await tx.commit();
      return { identity, alreadyReady: true };
    }
    // Never steal an expired lease. A paused old build could still resume and
    // commit business commands, even after a new build has completed. Normal
    // failures release their lease below. A hard crash requires an operator to
    // confirm the old build has terminated before explicitly clearing its lock.
    if (marker.provision_lease) throw new DemoProvisionError("BUSY");
    await tx.execute({
      sql: `UPDATE ${DEMO_MARKER_TABLE} SET provision_lease=?,provision_lease_until=? WHERE id=1 AND status='provisioning'`,
      args: [lease, Date.now() + LEASE_MS],
    });
    await tx.commit();
    return { identity: { ...identity, provisionLease: lease }, alreadyReady: false };
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    if (error instanceof DemoProvisionError) throw error;
    throw new DemoProvisionError("INSTANCE_MISMATCH");
  } finally { tx.close(); }
}

/**
 * Build-only provisioner. No runtime db import, schema initialization, implicit
 * file fallback, production clone, cleanup/reset, login bypass or provider call.
 * populate must use this same process environment and normal business services.
 */
export async function provisionDemoDatabase(
  populate: (identity: DemoFixtureIdentity) => Promise<void>,
  env: Environment = process.env,
): Promise<{ status: "SKIPPED" | "READY" | "ALREADY_READY" }> {
  if (env.RUNORY_DEMO_ENABLED !== "true") return { status: "SKIPPED" };
  if (!isDemoDeploymentConfigured(env)) throw new DemoProvisionError("CONFIGURATION");
  let config: ReturnType<typeof getDatabaseConnectionConfig>;
  try { config = getDatabaseConnectionConfig(env); }
  catch { throw new DemoProvisionError("CONFIGURATION"); }
  if (!config || (config.isRemote && !config.authToken)) throw new DemoProvisionError("CONFIGURATION");
  // Tests may explicitly point at file: databases; no local fallback is ever
  // selected here. Hosted runs must still pass the exact dedicated-project gate.
  if (!config.isRemote && !config.url.startsWith("file:")) throw new DemoProvisionError("CONFIGURATION");
  let client: Client;
  try { client = createClient({ url: config.url, ...(config.authToken ? { authToken: config.authToken } : {}) }); }
  catch { throw new DemoProvisionError("CONFIGURATION"); }
  const lease = randomUUID();
  let acquired = false;
  try {
    const prepared = await acquire(client, env, lease);
    if (prepared.alreadyReady) {
      await getDemoSessionMetadata(env);
      return { status: "ALREADY_READY" };
    }
    acquired = true;
    await populate(prepared.identity);
    const marked = await client.execute({
      sql: `UPDATE ${DEMO_MARKER_TABLE} SET status='ready'
        WHERE id=1 AND status='provisioning' AND provision_lease=? AND provision_lease_until>?`,
      args: [lease, Date.now()],
    });
    if (marked.rowsAffected !== 1) throw new DemoProvisionError("BUSY");
    // The session issuer's independent raw identity/tenant validation is the
    // final acceptance condition, rather than assuming successful seed calls.
    await getDemoSessionMetadata(env);
    await client.execute({
      sql: `UPDATE ${DEMO_MARKER_TABLE} SET provision_lease=NULL,provision_lease_until=NULL WHERE id=1 AND provision_lease=?`, args: [lease],
    });
    acquired = false;
    return { status: "READY" };
  } catch (error) {
    if (acquired) {
      await client.execute({
        sql: `UPDATE ${DEMO_MARKER_TABLE} SET status='provisioning',provision_lease=NULL,provision_lease_until=NULL
          WHERE id=1 AND provision_lease=?`, args: [lease],
      }).catch(() => undefined);
    }
    if (error instanceof DemoProvisionError) throw error;
    // Driver errors can contain a connection string, token or record contents.
    throw new DemoProvisionError("FAILED");
  } finally { client.close(); }
}
