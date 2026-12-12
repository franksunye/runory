import { createClient, type Client, type Transaction } from "@libsql/client";
import { randomUUID } from "node:crypto";
import { getDatabaseConnectionConfig } from "./database-connection-config";
import { demoFixtureIdentity, type DemoFixtureIdentity } from "./demo-provision";
import { DEMO_MARKER_FORMAT, DEMO_MARKER_TABLE, DEMO_PROJECT_ID, DEMO_ROLE_ALIASES, getDemoSessionMetadata, isDemoDeploymentConfigured } from "./demo-session";

type Environment = Record<string, string | undefined>;
export const DEMO_SHOWCASE_VERSION = "acme-service-v1";
export const DEMO_OPERATIONS_VERSION = "acme-operations-v2";
export const DEMO_SHOWCASE_VERSIONS = [DEMO_SHOWCASE_VERSION, DEMO_OPERATIONS_VERSION] as const;
export const DEMO_SHOWCASE_TABLE = "runory_demo_showcase";
export interface DemoShowcaseIdentity extends DemoFixtureIdentity {
  showcaseLease: string;
  showcaseVersion: string;
  showcaseDate: string;
}
export class DemoShowcaseError extends Error {
  constructor(public readonly code: "CONFIGURATION" | "INSTANCE_MISMATCH" | "NO_SAMPLE_RESOURCES" | "BUSY" | "FAILED") {
    super(`Demo showcase refused (${code}).`);
  }
}
function check(value: unknown): asserts value { if (!value) throw new DemoShowcaseError("INSTANCE_MISMATCH"); }
function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
function countsRecord(value: unknown): Record<string, number> {
  check(value && typeof value === "object" && !Array.isArray(value));
  const entries = Object.entries(value);
  check(entries.length <= 32 && entries.every(([key, count]) => /^[a-z][a-zA-Z0-9_]{0,63}$/.test(key)
    && Number.isSafeInteger(count) && count >= 0));
  return Object.fromEntries(entries);
}

/** Recheck the ready fixture and its persisted roles inside the write fence. */
export async function readReadyDemoIdentity(tx: Transaction, env: Environment): Promise<DemoFixtureIdentity> {
  const rows = (await tx.execute(`SELECT * FROM ${DEMO_MARKER_TABLE} LIMIT 2`)).rows;
  const marker = rows[0];
  check(rows.length === 1 && Number(marker.id) === 1 && marker.format === DEMO_MARKER_FORMAT
    && marker.status === "ready" && marker.instance_id === env.RUNORY_DEMO_INSTANCE_ID
    && marker.vercel_project_id === DEMO_PROJECT_ID && typeof marker.created_at === "string"
    && Number.isFinite(Date.parse(marker.created_at)));
  const identity = demoFixtureIdentity(env.RUNORY_DEMO_INSTANCE_ID!, marker.created_at);
  check(marker.workspace_id === identity.workspaceId && typeof marker.role_users_json === "string" && marker.role_users_json.length < 4096);
  const users = JSON.parse(marker.role_users_json) as Record<string, unknown>;
  check(users && !Array.isArray(users) && Object.keys(users).length === 4
    && DEMO_ROLE_ALIASES.every(role => users[role] === identity.roleUsers[role]));
  if (marker.provision_lease) throw new DemoShowcaseError("BUSY");
  const prefix = env.SAAS_TABLE_PREFIX ?? "saas_";
  check(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(prefix));
  const workspaces = (await tx.execute({
    sql: `SELECT w.slug FROM ${prefix}workspaces w
      JOIN ${prefix}workspace_tenants wt ON wt.workspace_id=w.id
      JOIN ${prefix}organizations o ON o.id=wt.organization_id
      WHERE w.id=? AND o.id=? AND w.status='active' AND o.status='active'`,
    args: [identity.workspaceId, identity.organizationId],
  })).rows;
  check(workspaces.length === 1 && workspaces[0].slug === identity.workspaceSlug);
  for (const role of DEMO_ROLE_ALIASES) {
    const members = (await tx.execute({
      sql: `SELECT u.external_id,u.email,u.display_name,wm.role AS workspace_role,om.role AS organization_role
        FROM ${prefix}users u
        JOIN ${prefix}workspace_memberships wm ON wm.user_id=u.id AND wm.workspace_id=? AND wm.status='active'
        JOIN ${prefix}organization_memberships om ON om.user_id=u.id AND om.organization_id=? AND om.status='active'
        WHERE u.id=? AND u.status='active'
          AND (SELECT COUNT(*) FROM ${prefix}workspace_memberships x WHERE x.user_id=u.id AND x.status='active')=1
          AND (SELECT COUNT(*) FROM ${prefix}organization_memberships x WHERE x.user_id=u.id AND x.status='active')=1`,
      args: [identity.workspaceId, identity.organizationId, identity.roleUsers[role]],
    })).rows;
    const member = members[0];
    check(members.length === 1 && member.external_id === `demo:${identity.instanceId}:${role}`
      && typeof member.email === "string" && /^[a-zA-Z0-9._+-]+@runory\.invalid$/.test(member.email)
      && typeof member.display_name === "string" && member.display_name.length > 0
      && member.workspace_role === (role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member")
      && member.organization_role === (role === "owner" ? "owner" : "member"));
  }
  return identity;
}

async function acquire(client: Client, env: Environment, lease: string, version: string) {
  const tx = await client.transaction("write");
  try {
    const identity = await readReadyDemoIdentity(tx, env);
    const exists = (await tx.execute(`SELECT name FROM sqlite_master WHERE type='table' AND name='${DEMO_SHOWCASE_TABLE}'`)).rows.length === 1;
    const rows = exists ? (await tx.execute(`SELECT * FROM ${DEMO_SHOWCASE_TABLE} LIMIT 3`)).rows : [];
    check(rows.length <= DEMO_SHOWCASE_VERSIONS.length);
    for (const row of rows) {
      check(DEMO_SHOWCASE_VERSIONS.includes(row.version as typeof DEMO_SHOWCASE_VERSIONS[number])
        && row.instance_id === identity.instanceId && row.workspace_id === identity.workspaceId
        && ["pending", "running", "ready"].includes(String(row.status)) && validDate(row.showcase_date));
      // One writer across every expansion stage. A paused build may still
      // resume, so build leases are never stolen by a later build.
      if (row.lease) throw new DemoShowcaseError("BUSY");
    }
    const current = rows.find(row => row.version === version);
    const base = rows.find(row => row.version === DEMO_SHOWCASE_VERSION);
    if (version !== DEMO_SHOWCASE_VERSION) check(base?.status === "ready");
    let showcaseDate = new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0, 10);
    if (base) showcaseDate = String(base.showcase_date);
    check(rows.every(row => row.showcase_date === showcaseDate));
    if (current) {
      showcaseDate = String(current.showcase_date);
      if (current.status === "ready") {
        const counts = countsRecord(JSON.parse(String(current.counts_json)));
        await tx.commit();
        return { alreadyReady: true as const, counts };
      }
      check(current.status === "pending");
    }
    // No DDL is permitted until the existing Demo and all four identities pass.
    if (!exists) await tx.execute(`CREATE TABLE ${DEMO_SHOWCASE_TABLE} (
      version TEXT PRIMARY KEY, instance_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','running','ready')), lease TEXT,
      showcase_date TEXT NOT NULL, created_at TEXT NOT NULL, completed_at TEXT, counts_json TEXT
    )`);
    if (current) {
      const updated = await tx.execute({ sql: `UPDATE ${DEMO_SHOWCASE_TABLE} SET status='running',lease=?
        WHERE version=? AND instance_id=? AND workspace_id=? AND status='pending' AND (lease IS NULL OR lease='')`,
        args: [lease, version, identity.instanceId, identity.workspaceId] });
      if (updated.rowsAffected !== 1) throw new DemoShowcaseError("BUSY");
    } else await tx.execute({ sql: `INSERT INTO ${DEMO_SHOWCASE_TABLE}
      (version,instance_id,workspace_id,status,lease,showcase_date,created_at) VALUES(?,?,?,'running',?,?,?)`,
      args: [version, identity.instanceId, identity.workspaceId, lease, showcaseDate, new Date().toISOString()] });
    await tx.commit();
    return { alreadyReady: false as const, identity: { ...identity, showcaseLease: lease, showcaseVersion: version, showcaseDate } };
  } catch (error) {
    await tx.rollback().catch(() => undefined);
    if (error instanceof DemoShowcaseError) throw error;
    throw new DemoShowcaseError("INSTANCE_MISMATCH");
  } finally { tx.close(); }
}

/** Build-only, opt-in enrichment after the required backup; never a reset. */
export async function provisionDemoShowcase(
  populate: (identity: DemoShowcaseIdentity) => Promise<Record<string, number>>,
  env: Environment = process.env,
): Promise<{ status: "SKIPPED" | "READY" | "ALREADY_READY"; counts?: Record<string, number> }> {
  if (env.RUNORY_DEMO_ENABLED !== "true" || !env.RUNORY_DEMO_SHOWCASE_VERSION) return { status: "SKIPPED" };
  const targetIndex = DEMO_SHOWCASE_VERSIONS.indexOf(env.RUNORY_DEMO_SHOWCASE_VERSION as typeof DEMO_SHOWCASE_VERSIONS[number]);
  if (targetIndex < 0 || !isDemoDeploymentConfigured(env)) throw new DemoShowcaseError("CONFIGURATION");
  let config: ReturnType<typeof getDatabaseConnectionConfig>;
  try { config = getDatabaseConnectionConfig(env); }
  catch { throw new DemoShowcaseError("CONFIGURATION"); }
  if (!config || (config.isRemote && (!config.authToken || env.RUNORY_RELEASE_BACKUP_REQUIRED !== "1"))) throw new DemoShowcaseError("CONFIGURATION");
  // Raw read-only validation happens before opening the write client or importing
  // application helpers. A wrong database must retain its exact schema and data.
  try { await getDemoSessionMetadata(env); }
  catch { throw new DemoShowcaseError("INSTANCE_MISMATCH"); }
  let client: Client;
  try { client = createClient({ url: config.url, ...(config.authToken ? { authToken: config.authToken } : {}) }); }
  catch { throw new DemoShowcaseError("CONFIGURATION"); }
  const lease = randomUUID();
  let acquired: DemoShowcaseIdentity | undefined;
  try {
    let changed = false;
    let counts: Record<string, number> = {};
    for (const version of DEMO_SHOWCASE_VERSIONS.slice(0, targetIndex + 1)) {
      const prepared = await acquire(client, env, lease, version);
      if (prepared.alreadyReady) { counts = prepared.counts; continue; }
      acquired = prepared.identity;
      counts = countsRecord(await populate(acquired));
      const tx = await client.transaction("write");
      try {
        const currentIdentity = await readReadyDemoIdentity(tx, env);
        check(currentIdentity.createdAt === acquired.createdAt);
        const updated = await tx.execute({ sql: `UPDATE ${DEMO_SHOWCASE_TABLE} SET status='ready',lease=NULL,completed_at=?,counts_json=?
          WHERE version=? AND instance_id=? AND workspace_id=? AND status='running' AND lease=? AND showcase_date=?`,
          args: [new Date().toISOString(), JSON.stringify(counts), version, acquired.instanceId, acquired.workspaceId, lease, acquired.showcaseDate] });
        if (updated.rowsAffected !== 1) throw new DemoShowcaseError("BUSY");
        await tx.commit();
      } catch (error) { await tx.rollback().catch(() => undefined); throw error; }
      finally { tx.close(); }
      acquired = undefined;
      changed = true;
    }
    return { status: changed ? "READY" : "ALREADY_READY", counts };
  } catch (error) {
    if (acquired) await client.execute({ sql: `UPDATE ${DEMO_SHOWCASE_TABLE} SET status='pending',lease=NULL
      WHERE version=? AND instance_id=? AND workspace_id=? AND status='running' AND lease=?`,
      args: [acquired.showcaseVersion, acquired.instanceId, acquired.workspaceId, lease] }).catch(() => undefined);
    if (error instanceof DemoShowcaseError) throw error;
    throw new DemoShowcaseError("FAILED");
  } finally { client.close(); }
}
