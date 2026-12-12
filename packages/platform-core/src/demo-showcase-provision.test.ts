import { createClient, type Client } from "@libsql/client";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DEMO_PROJECT_ID } from "./demo-session";
import { provisionDemoDatabase, type DemoFixtureIdentity } from "./demo-provision";
import { DEMO_SHOWCASE_VERSION, DEMO_OPERATIONS_VERSION, provisionDemoShowcase, type DemoShowcaseIdentity } from "./demo-showcase-provision";

const directory = mkdtempSync(join(tmpdir(), "runory-demo-showcase-"));
let sequence = 0;
function environment() {
  const path = join(directory, `${++sequence}.db`);
  return { path, env: { RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID,
    RUNORY_DEMO_INSTANCE_ID: "runory_showcase_testing", LIBSQL_URL: `file:${path}`,
    RUNORY_DEMO_SHOWCASE_VERSION: DEMO_SHOWCASE_VERSION, RUNORY_RELEASE_BACKUP_REQUIRED: "1" } };
}
afterAll(() => rmSync(directory, { recursive: true, force: true }));

async function withClient<T>(url: string, action: (client: Client) => Promise<T>): Promise<T> {
  const client = createClient({ url });
  try { return await action(client); } finally { client.close(); }
}
async function minimalIdentities(url: string, identity: DemoFixtureIdentity) {
  await withClient(url, async client => {
    await client.executeMultiple(`CREATE TABLE saas_workspaces(id TEXT PRIMARY KEY,slug TEXT,name TEXT,status TEXT);
      CREATE TABLE saas_organizations(id TEXT PRIMARY KEY,status TEXT);
      CREATE TABLE saas_workspace_tenants(workspace_id TEXT PRIMARY KEY,organization_id TEXT);
      CREATE TABLE saas_users(id TEXT PRIMARY KEY,external_id TEXT,email TEXT,display_name TEXT,status TEXT,avatar_url TEXT);
      CREATE TABLE saas_workspace_memberships(user_id TEXT,workspace_id TEXT,role TEXT,status TEXT);
      CREATE TABLE saas_organization_memberships(user_id TEXT,organization_id TEXT,role TEXT,status TEXT);`);
    await client.execute({ sql: "INSERT INTO saas_workspaces VALUES(?,?,?,'active')", args: [identity.workspaceId, identity.workspaceSlug, "Acme Service Co."] });
    await client.execute({ sql: "INSERT INTO saas_organizations VALUES(?,'active')", args: [identity.organizationId] });
    await client.execute({ sql: "INSERT INTO saas_workspace_tenants VALUES(?,?)", args: [identity.workspaceId, identity.organizationId] });
    for (const [role, id] of Object.entries(identity.roleUsers)) {
      await client.execute({ sql: "INSERT INTO saas_users(id,external_id,email,display_name,status) VALUES(?,?,?,?,'active')", args: [id, `demo:${identity.instanceId}:${role}`, `${role}@runory.invalid`, role] });
      await client.execute({ sql: "INSERT INTO saas_workspace_memberships VALUES(?,?,?,'active')", args: [id, identity.workspaceId, role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member"] });
      await client.execute({ sql: "INSERT INTO saas_organization_memberships VALUES(?,?,?,'active')", args: [id, identity.organizationId, role === "owner" ? "owner" : "member"] });
    }
  });
}
async function readyDemo(env: ReturnType<typeof environment>["env"]) {
  await expect(provisionDemoDatabase(identity => minimalIdentities(env.LIBSQL_URL, identity), env)).resolves.toEqual({ status: "READY" });
}
async function populateRecord(url: string) {
  return withClient(url, async client => {
    await client.execute("CREATE TABLE IF NOT EXISTS showcase_business(id TEXT PRIMARY KEY,value TEXT)");
    await client.execute("INSERT INTO showcase_business VALUES('one','Initial note') ON CONFLICT(id) DO NOTHING");
    return { records: Number((await client.execute("SELECT COUNT(*) AS count FROM showcase_business")).rows[0].count) };
  });
}

describe("explicit Demo showcase provisioning", () => {
  it("runs ordered additive stages for a fresh v2 request and never reruns or rewrites ready v1", async () => {
    const { env } = environment();
    await readyDemo(env);
    const versions: string[] = [];
    const populate = vi.fn(async (identity: DemoShowcaseIdentity) => { versions.push(identity.showcaseVersion); return { records: versions.length }; });
    await expect(provisionDemoShowcase(populate, { ...env, RUNORY_DEMO_SHOWCASE_VERSION: DEMO_OPERATIONS_VERSION }))
      .resolves.toEqual({ status: "READY", counts: { records: 2 } });
    expect(versions).toEqual([DEMO_SHOWCASE_VERSION, DEMO_OPERATIONS_VERSION]);
    await withClient(env.LIBSQL_URL, async client => {
      const before = (await client.execute("SELECT * FROM runory_demo_showcase ORDER BY version")).rows;
      expect(new Set(before.map(row => row.showcase_date)).size).toBe(1);
      await expect(provisionDemoShowcase(populate, { ...env, RUNORY_DEMO_SHOWCASE_VERSION: DEMO_OPERATIONS_VERSION }))
        .resolves.toEqual({ status: "ALREADY_READY", counts: { records: 2 } });
      await expect(provisionDemoShowcase(populate, env)).resolves.toEqual({ status: "ALREADY_READY", counts: { records: 1 } });
      expect((await client.execute("SELECT * FROM runory_demo_showcase ORDER BY version")).rows).toEqual(before);
      expect(populate).toHaveBeenCalledTimes(2);
    });
  });

  it("keeps the original version receipt and sample date when upgrading an existing v1", async () => {
    const { env } = environment(); await readyDemo(env);
    await provisionDemoShowcase(async () => ({ records: 4 }), env);
    await withClient(env.LIBSQL_URL, async client => {
      await client.execute("UPDATE runory_demo_showcase SET showcase_date='2026-01-03'");
      const before = (await client.execute("SELECT * FROM runory_demo_showcase")).rows;
      const populate = vi.fn(async (identity: DemoShowcaseIdentity) => {
        expect(identity.showcaseVersion).toBe(DEMO_OPERATIONS_VERSION);
        expect(identity.showcaseDate).toBe("2026-01-03"); return { records: 10 };
      });
      await expect(provisionDemoShowcase(populate, { ...env, RUNORY_DEMO_SHOWCASE_VERSION: DEMO_OPERATIONS_VERSION }))
        .resolves.toEqual({ status: "READY", counts: { records: 10 } });
      expect((await client.execute({ sql: "SELECT * FROM runory_demo_showcase WHERE version=?", args: [DEMO_SHOWCASE_VERSION] })).rows).toEqual(before);
      expect(populate).toHaveBeenCalledTimes(1);
    });
  });

  it("skips absent opt-in and ordinary Cloud without connecting or invoking the business runtime", async () => {
    for (const overrides of [{ RUNORY_DEMO_SHOWCASE_VERSION: undefined }, { RUNORY_DEMO_ENABLED: "false" }]) {
      const { env, path } = environment(), populate = vi.fn();
      await expect(provisionDemoShowcase(populate, { ...env, ...overrides })).resolves.toEqual({ status: "SKIPPED" });
      expect(populate).not.toHaveBeenCalled();
      expect(existsSync(path)).toBe(false);
    }
  });

  it("refuses unsupported versions and unsafe configuration before opening a connection", async () => {
    for (const overrides of [
      { RUNORY_DEMO_SHOWCASE_VERSION: "unknown-v2" }, { VERCEL_PROJECT_ID: "ordinary-cloud" },
      { PLATFORM_DEV_BOOTSTRAP: "true" }, { STRIPE_SECRET_KEY: "must-not-be-logged" }, { LIBSQL_URL: undefined },
      { LIBSQL_URL: "libsql://must-not-connect.invalid", LIBSQL_AUTH_TOKEN: "sensitive-token", RUNORY_RELEASE_BACKUP_REQUIRED: "0" },
      { LIBSQL_URL: "libsql://must-not-connect.invalid", LIBSQL_AUTH_TOKEN: undefined },
    ]) {
      const { env, path } = environment(), populate = vi.fn();
      await expect(provisionDemoShowcase(populate, { ...env, ...overrides })).rejects.toMatchObject({ code: "CONFIGURATION" });
      expect(populate).not.toHaveBeenCalled();
      expect(existsSync(path)).toBe(false);
    }
  });

  it("leaves an unmarked nonempty database untouched", async () => {
    const { env } = environment();
    await withClient(env.LIBSQL_URL, async client => {
      await client.execute("CREATE TABLE customer_data(id TEXT PRIMARY KEY,value TEXT)");
      await client.execute("INSERT INTO customer_data VALUES('private','Existing business data')");
      const schema = (await client.execute("SELECT type,name,sql FROM sqlite_master ORDER BY name")).rows;
      const populate = vi.fn();
      await expect(provisionDemoShowcase(populate, env)).rejects.toMatchObject({ code: "INSTANCE_MISMATCH" });
      expect(populate).not.toHaveBeenCalled();
      expect((await client.execute("SELECT type,name,sql FROM sqlite_master ORDER BY name")).rows).toEqual(schema);
      expect((await client.execute("SELECT * FROM customer_data")).rows).toEqual([{ id: "private", value: "Existing business data" }]);
    });
  });

  it("refuses invalid markers and persisted identities before creating the showcase table", async () => {
    for (const statement of [
      "UPDATE runory_demo_instance SET format='foreign/v1'",
      "UPDATE runory_demo_instance SET status='provisioning'",
      "UPDATE runory_demo_instance SET created_at='invalid'",
      "UPDATE saas_workspaces SET slug='different-demo-workspace'",
      "UPDATE saas_workspace_memberships SET role='admin' WHERE role='viewer'",
      "UPDATE saas_users SET email='ordinary@example.test' WHERE display_name='technician'",
    ]) {
      const { env } = environment();
      await readyDemo(env);
      await withClient(env.LIBSQL_URL, async client => {
        await client.execute(statement);
        const schema = (await client.execute("SELECT type,name,sql FROM sqlite_master ORDER BY name")).rows;
        const marker = (await client.execute("SELECT * FROM runory_demo_instance")).rows;
        const populate = vi.fn();
        await expect(provisionDemoShowcase(populate, env)).rejects.toMatchObject({ code: "INSTANCE_MISMATCH" });
        expect(populate).not.toHaveBeenCalled();
        expect((await client.execute("SELECT type,name,sql FROM sqlite_master ORDER BY name")).rows).toEqual(schema);
        expect((await client.execute("SELECT * FROM runory_demo_instance")).rows).toEqual(marker);
      });
    }
  });

  it("populates once, then preserves reviewed data and both markers without writes", async () => {
    const { env } = environment();
    await readyDemo(env);
    const populate = vi.fn(async (identity: DemoShowcaseIdentity) => {
      expect(identity.showcaseVersion).toBe(DEMO_SHOWCASE_VERSION);
      expect(identity.showcaseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(identity.showcaseLease.length).toBeGreaterThan(20);
      await withClient(env.LIBSQL_URL, async client => {
        expect((await client.execute("SELECT created_at FROM runory_demo_instance")).rows[0].created_at).toBe(identity.createdAt);
        expect((await client.execute("SELECT status,lease FROM runory_demo_showcase")).rows[0]).toEqual({ status: "running", lease: identity.showcaseLease });
      });
      return populateRecord(env.LIBSQL_URL);
    });
    await expect(provisionDemoShowcase(populate, env)).resolves.toEqual({ status: "READY", counts: { records: 1 } });
    await withClient(env.LIBSQL_URL, async client => {
      await client.execute("UPDATE showcase_business SET value='Reviewed by the Owner'");
      const receipt = (await client.execute("SELECT * FROM runory_demo_showcase")).rows;
      const marker = (await client.execute("SELECT * FROM runory_demo_instance")).rows;
      const users = (await client.execute("SELECT * FROM saas_users ORDER BY id")).rows;
      await expect(provisionDemoShowcase(populate, env)).resolves.toEqual({ status: "ALREADY_READY", counts: { records: 1 } });
      expect(populate).toHaveBeenCalledTimes(1);
      expect((await client.execute("SELECT * FROM runory_demo_showcase")).rows).toEqual(receipt);
      expect((await client.execute("SELECT * FROM runory_demo_instance")).rows).toEqual(marker);
      expect((await client.execute("SELECT * FROM saas_users ORDER BY id")).rows).toEqual(users);
      expect((await client.execute("SELECT * FROM showcase_business")).rows).toEqual([{ id: "one", value: "Reviewed by the Owner" }]);
    });
  });

  it("keeps partial records and the fixed date when retrying a sanitized failure", async () => {
    const { env } = environment();
    await readyDemo(env);
    let date = "";
    await expect(provisionDemoShowcase(async identity => {
      date = identity.showcaseDate;
      await populateRecord(env.LIBSQL_URL);
      throw new Error("provider failure with a secret credential");
    }, env)).rejects.toThrow("Demo showcase refused (FAILED).");
    await withClient(env.LIBSQL_URL, async client => {
      expect((await client.execute("SELECT status,lease,showcase_date FROM runory_demo_showcase")).rows)
        .toEqual([{ status: "pending", lease: null, showcase_date: date }]);
      await client.execute("UPDATE showcase_business SET value='Keep this review'");
    });
    await expect(provisionDemoShowcase(async identity => {
      expect(identity.showcaseDate).toBe(date);
      return populateRecord(env.LIBSQL_URL);
    }, env)).resolves.toEqual({ status: "READY", counts: { records: 1 } });
    await withClient(env.LIBSQL_URL, async client => {
      expect((await client.execute("SELECT * FROM showcase_business")).rows).toEqual([{ id: "one", value: "Keep this review" }]);
      expect((await client.execute("SELECT status,provision_lease FROM runory_demo_instance")).rows).toEqual([{ status: "ready", provision_lease: null }]);
    });
  });

  it("rejects a concurrent callback and never steals a nonempty lease", async () => {
    const { env } = environment();
    await readyDemo(env);
    let started!: () => void, resume!: () => void;
    const running = new Promise<void>(resolve => { started = resolve; });
    const released = new Promise<void>(resolve => { resume = resolve; });
    const first = provisionDemoShowcase(async () => { started(); await released; return populateRecord(env.LIBSQL_URL); }, env);
    await running;
    try {
      await withClient(env.LIBSQL_URL, client => client.execute("UPDATE runory_demo_showcase SET created_at='2000-01-01T00:00:00Z'"));
      const populate = vi.fn();
      await expect(provisionDemoShowcase(populate, env)).rejects.toMatchObject({ code: "BUSY" });
      expect(populate).not.toHaveBeenCalled();
    } finally { resume(); }
    await expect(first).resolves.toEqual({ status: "READY", counts: { records: 1 } });
  });

  it.each(["instance_id", "workspace_id", "version"])("refuses a mismatched showcase %s without changing its receipt", async field => {
    const { env } = environment();
    await readyDemo(env);
    await provisionDemoShowcase(() => Promise.resolve({ records: 0 }), env);
    await withClient(env.LIBSQL_URL, async client => {
      await client.execute(`UPDATE runory_demo_showcase SET ${field}='foreign'`);
      const before = (await client.execute("SELECT * FROM runory_demo_showcase")).rows;
      const populate = vi.fn();
      await expect(provisionDemoShowcase(populate, env)).rejects.toMatchObject({ code: "INSTANCE_MISMATCH" });
      expect(populate).not.toHaveBeenCalled();
      expect((await client.execute("SELECT * FROM runory_demo_showcase")).rows).toEqual(before);
    });
  });

  it("cannot finish or clear a lease that it no longer owns", async () => {
    const { env } = environment();
    await readyDemo(env);
    await expect(provisionDemoShowcase(async () => {
      await withClient(env.LIBSQL_URL, client => client.execute("UPDATE runory_demo_showcase SET lease='replacement-lease'"));
      return { records: 0 };
    }, env)).rejects.toMatchObject({ code: "BUSY" });
    await withClient(env.LIBSQL_URL, async client => {
      expect((await client.execute("SELECT status,lease,counts_json FROM runory_demo_showcase")).rows)
        .toEqual([{ status: "running", lease: "replacement-lease", counts_json: null }]);
    });
  });
});
