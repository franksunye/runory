import { createClient } from "@libsql/client";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DEMO_PROJECT_ID } from "./demo-session";
import { provisionDemoDatabase, type DemoFixtureIdentity } from "./demo-provision";

const directory = mkdtempSync(join(tmpdir(), "runory-demo-provision-"));
let sequence = 0;
function environment() {
  const path = join(directory, `${++sequence}.db`);
  return { path, env: { RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID,
    RUNORY_DEMO_INSTANCE_ID: "runory_demo_testing", LIBSQL_URL: `file:${path}` } };
}
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function minimalIdentities(url: string, identity: DemoFixtureIdentity, invalid = false) {
  const client = createClient({ url });
  try {
    await client.executeMultiple(`CREATE TABLE IF NOT EXISTS saas_workspaces(id TEXT PRIMARY KEY,slug TEXT,name TEXT,status TEXT);
      CREATE TABLE IF NOT EXISTS saas_organizations(id TEXT PRIMARY KEY,status TEXT);
      CREATE TABLE IF NOT EXISTS saas_workspace_tenants(workspace_id TEXT PRIMARY KEY,organization_id TEXT);
      CREATE TABLE IF NOT EXISTS saas_users(id TEXT PRIMARY KEY,external_id TEXT,email TEXT,display_name TEXT,status TEXT,avatar_url TEXT);
      CREATE TABLE IF NOT EXISTS saas_workspace_memberships(user_id TEXT,workspace_id TEXT,role TEXT,status TEXT);
      CREATE TABLE IF NOT EXISTS saas_organization_memberships(user_id TEXT,organization_id TEXT,role TEXT,status TEXT);`);
    await client.execute({ sql: "INSERT INTO saas_workspaces VALUES(?,?,?,'active')", args: [identity.workspaceId, identity.workspaceSlug, "Demo"] });
    await client.execute({ sql: "INSERT INTO saas_organizations VALUES(?,'active')", args: [identity.organizationId] });
    await client.execute({ sql: "INSERT INTO saas_workspace_tenants VALUES(?,?)", args: [identity.workspaceId, identity.organizationId] });
    for (const [role, id] of Object.entries(identity.roleUsers)) {
      await client.execute({ sql: "INSERT INTO saas_users(id,external_id,email,display_name,status) VALUES(?,?,?,?,'active')", args: [id, `demo:${identity.instanceId}:${role}`, `${role}@runory.invalid`, role] });
      await client.execute({ sql: "INSERT INTO saas_workspace_memberships VALUES(?,?,?,'active')", args: [id, identity.workspaceId, role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member"] });
      await client.execute({ sql: "INSERT INTO saas_organization_memberships VALUES(?,?,?,'active')", args: [id, identity.organizationId, role === "owner" || invalid ? "owner" : "member"] });
    }
  } finally { client.close(); }
}

describe("dedicated Demo database provisioning", () => {
  it("skips ordinary production builds without opening a database or importing fixture runtime", async () => {
    const populate = vi.fn();
    const { env, path } = environment();
    await expect(provisionDemoDatabase(populate, { ...env, RUNORY_DEMO_ENABLED: "false" })).resolves.toEqual({ status: "SKIPPED" });
    expect(populate).not.toHaveBeenCalled();
    expect(existsSync(path)).toBe(false);
  });

  it("rejects a foreign project, unsafe credentials, missing connection and permissive dev identity before connecting", async () => {
    for (const extra of [
      { VERCEL_PROJECT_ID: "production-project" }, { RETELL_API_KEY: "must-not-be-logged" },
      { PLATFORM_DEV_BOOTSTRAP: "true" }, { RUNORY_DEMO_INSTANCE_ID: "bad" }, { LIBSQL_URL: undefined },
    ]) {
      const { env, path } = environment();
      await expect(provisionDemoDatabase(vi.fn(), { ...env, ...extra })).rejects.toMatchObject({ code: "CONFIGURATION" });
      expect(existsSync(path)).toBe(false);
    }
  });

  it("refuses an unmarked nonempty database with no schema or row mutations", async () => {
    const { env } = environment();
    const client = createClient({ url: env.LIBSQL_URL });
    try {
      await client.execute("CREATE TABLE customer_data(id TEXT PRIMARY KEY, name TEXT)");
      await client.execute("INSERT INTO customer_data VALUES('existing','Private existing record')");
      const before = (await client.execute("SELECT type,name,sql FROM sqlite_master")).rows;
      const populate = vi.fn();
      await expect(provisionDemoDatabase(populate, env)).rejects.toMatchObject({ code: "NONEMPTY_DATABASE" });
      expect(populate).not.toHaveBeenCalled();
      expect((await client.execute("SELECT type,name,sql FROM sqlite_master")).rows).toEqual(before);
      expect((await client.execute("SELECT * FROM customer_data")).rows).toEqual([{ id: "existing", name: "Private existing record" }]);
    } finally { client.close(); }
  });

  it("resumes a failed matching instance, then makes later builds read-only", async () => {
    const { env } = environment();
    await expect(provisionDemoDatabase(async () => { throw new Error("provider error containing a secret"); }, env))
      .rejects.toThrow("Demo provisioning refused (FAILED).");
    const client = createClient({ url: env.LIBSQL_URL });
    try {
      expect((await client.execute("SELECT status,provision_lease FROM runory_demo_instance")).rows)
        .toEqual([{ status: "provisioning", provision_lease: null }]);
      await expect(provisionDemoDatabase(identity => minimalIdentities(env.LIBSQL_URL, identity), env)).resolves.toEqual({ status: "READY" });
      const before = (await client.execute("SELECT * FROM runory_demo_instance")).rows;
      const usersBefore = (await client.execute("SELECT * FROM saas_users ORDER BY id")).rows;
      expect(usersBefore.every(row => row.avatar_url === null)).toBe(true);
      const populate = vi.fn();
      await expect(provisionDemoDatabase(populate, env)).resolves.toEqual({ status: "ALREADY_READY" });
      expect(populate).not.toHaveBeenCalled();
      expect((await client.execute("SELECT * FROM runory_demo_instance")).rows).toEqual(before);
      expect((await client.execute("SELECT * FROM saas_users ORDER BY id")).rows).toEqual(usersBefore);
      await expect(provisionDemoDatabase(populate, { ...env, RUNORY_DEMO_INSTANCE_ID: "another_demo_instance" }))
        .rejects.toMatchObject({ code: "INSTANCE_MISMATCH" });
      expect((await client.execute("SELECT * FROM runory_demo_instance")).rows).toEqual(before);
    } finally { client.close(); }
  });

  it("prevents overlapping initialization and accepts the one complete fixture", async () => {
    const { env } = environment();
    let started!: () => void;
    let release!: () => void;
    const start = new Promise<void>(resolve => { started = resolve; });
    const resume = new Promise<void>(resolve => { release = resolve; });
    const first = provisionDemoDatabase(async identity => { started(); await resume; await minimalIdentities(env.LIBSQL_URL, identity); }, env);
    await start;
    await expect(provisionDemoDatabase(vi.fn(), env)).rejects.toMatchObject({ code: "BUSY" });
    release();
    await expect(first).resolves.toEqual({ status: "READY" });
  });

  it("never leaves an invalid role fixture ready", async () => {
    const { env } = environment();
    await expect(provisionDemoDatabase(identity => minimalIdentities(env.LIBSQL_URL, identity, true), env)).rejects.toMatchObject({ code: "FAILED" });
    const client = createClient({ url: env.LIBSQL_URL });
    try {
      expect((await client.execute("SELECT status,provision_lease FROM runory_demo_instance")).rows)
        .toEqual([{ status: "provisioning", provision_lease: null }]);
    } finally { client.close(); }
  });

  it("never steals an expired lease from a potentially paused old build", async () => {
    const { env } = environment();
    await expect(provisionDemoDatabase(async () => { throw new Error("Synthetic setup failure"); }, env)).rejects.toMatchObject({ code: "FAILED" });
    const client = createClient({ url: env.LIBSQL_URL });
    try {
      await client.execute("UPDATE runory_demo_instance SET provision_lease='paused-old-build',provision_lease_until=1 WHERE id=1");
      const before = (await client.execute("SELECT * FROM runory_demo_instance")).rows;
      const populate = vi.fn();
      await expect(provisionDemoDatabase(populate, env)).rejects.toMatchObject({ code: "BUSY" });
      expect(populate).not.toHaveBeenCalled();
      expect((await client.execute("SELECT * FROM runory_demo_instance")).rows).toEqual(before);
    } finally { client.close(); }
  });
});
