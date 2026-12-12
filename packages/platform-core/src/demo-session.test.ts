import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createDemoSession, getDemoSessionMetadata, isDemoDeploymentConfigured, DemoUnavailableError,
  DEMO_PROJECT_ID, DEMO_ROLE_ALIASES, DEMO_SESSION_TTL_SECONDS,
} from "./demo-session";
import { InvalidInputError, RateLimitError } from "./context";

let directory: string;
let client: Client;
let env: Record<string, string | undefined>;
const instance = "runory-demo-test";
const userIds = Object.fromEntries(DEMO_ROLE_ALIASES.map(role => [role, `usr_demo_${role}`]));
const request = { ip: "127.0.0.1", userAgent: "synthetic-demo-test" };
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

async function count(table: string) {
  return Number((await client.execute(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
}

beforeEach(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "runory-demo-auth-"));
  const url = `file:${path.join(directory, "demo.db")}`;
  env = {
    NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_ENABLED: "true", RUNORY_DEMO_INSTANCE_ID: instance,
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID, LIBSQL_URL: url,
  };
  client = createClient({ url });
  await client.executeMultiple(`
    CREATE TABLE runory_demo_instance(id INTEGER PRIMARY KEY,format TEXT,instance_id TEXT,vercel_project_id TEXT,
      workspace_id TEXT,role_users_json TEXT,status TEXT,created_at TEXT);
    CREATE TABLE saas_users(id TEXT PRIMARY KEY,external_id TEXT,email TEXT,display_name TEXT,status TEXT);
    CREATE TABLE saas_organizations(id TEXT PRIMARY KEY,status TEXT);
    CREATE TABLE saas_workspaces(id TEXT PRIMARY KEY,name TEXT,slug TEXT,status TEXT);
    CREATE TABLE saas_workspace_tenants(workspace_id TEXT PRIMARY KEY,organization_id TEXT);
    CREATE TABLE saas_workspace_memberships(user_id TEXT,workspace_id TEXT,role TEXT,status TEXT);
    CREATE TABLE saas_organization_memberships(user_id TEXT,organization_id TEXT,role TEXT,status TEXT);
    CREATE TABLE saas_sessions(id TEXT PRIMARY KEY,user_id TEXT,token_hash TEXT UNIQUE,status TEXT,ip_hash TEXT,
      user_agent_hash TEXT,created_at TEXT,last_used_at TEXT,expires_at TEXT,revoked_at TEXT);
    CREATE TABLE saas_rate_limit_buckets(id TEXT PRIMARY KEY,bucket_type TEXT,bucket_key TEXT,count INTEGER,
      window_start TEXT,window_end TEXT,UNIQUE(bucket_type,bucket_key,window_start));
    CREATE TABLE saas_audit_logs(id TEXT PRIMARY KEY,workspace_id TEXT,actor_type TEXT,actor_id TEXT,
      action TEXT,entity_type TEXT,entity_id TEXT,after_json TEXT,created_at TEXT);
    INSERT INTO saas_organizations VALUES('org_demo','active');
    INSERT INTO saas_workspaces VALUES('ws_demo','Runory Demo','runory-demo','active');
    INSERT INTO saas_workspace_tenants VALUES('ws_demo','org_demo');
  `);
  await client.execute({ sql: "INSERT INTO runory_demo_instance VALUES(1,'runory.demo/v1',?,?,'ws_demo',?,'ready',?)",
    args: [instance, DEMO_PROJECT_ID, JSON.stringify(userIds), new Date().toISOString()] });
  for (const role of DEMO_ROLE_ALIASES) {
    await client.batch([
      { sql: "INSERT INTO saas_users VALUES(?,?,?,?,'active')", args: [userIds[role], `demo:${instance}:${role}`, `${role}@runory.invalid`, `Demo ${role}`] },
      { sql: "INSERT INTO saas_organization_memberships VALUES(?,'org_demo',?,'active')", args: [userIds[role], role === "owner" ? "owner" : "member"] },
      { sql: "INSERT INTO saas_workspace_memberships VALUES(?,'ws_demo',?,'active')", args: [userIds[role], role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member"] },
    ], "write");
  }
});

afterEach(() => { client.close(); rmSync(directory, { recursive: true, force: true }); });

describe("isolated Demo configuration", () => {
  it("requires the dedicated deployment and rejects development or external provider access", () => {
    expect(isDemoDeploymentConfigured(env)).toBe(true);
    const invalid = [
      { RUNORY_DEMO_ENABLED: undefined }, { NODE_ENV: "development" }, { VERCEL: undefined },
      { VERCEL_ENV: "development" }, { VERCEL_PROJECT_ID: "prj_customer" },
      { RUNORY_DEMO_PROJECT_ID: "prj_customer" }, { RUNORY_DEMO_INSTANCE_ID: "../demo" },
      { PLATFORM_DEV_BOOTSTRAP: "true" }, { PLATFORM_TRUST_IDENTITY_HEADERS: "true" },
      { RUNORY_TRUST_IDENTITY_HEADERS: "true" }, { PLATFORM_OTP_RETURN_DEV_CODE: "true" },
      { NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP: "true" },
      { PLATFORM_ADMIN_EMAILS: "owner@runory.invalid" }, { RETELL_API_KEY: "credential" },
      { RETELL_WEBHOOK_SECRET: "credential" }, { RETELL_TOOL_SECRET: "credential" },
      { VAPID_PRIVATE_KEY: "credential" },
      { TWILIO_AUTH_TOKEN: "credential" }, { RESEND_API_KEY: "credential" },
      { STRIPE_SECRET_KEY: "credential" }, { STRIPE_WEBHOOK_SECRET: "credential" },
      { STRIPE_CONNECT_WEBHOOK_SECRET: "credential" }, { PLATFORM_MAIL_PROVIDER_URL: "https://mail.invalid" },
      { RUNORY_MAIL_PROVIDER_URL: "https://mail.invalid" }, { RUNORY_SELF_HOST_MAIL_MODE: "operator" },
      { RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED: "1" },
    ];
    for (const changes of invalid) expect(isDemoDeploymentConfigured({ ...env, ...changes })).toBe(false);
    expect(isDemoDeploymentConfigured({ ...env, BLOB_READ_WRITE_TOKEN: "isolated-storage-credential" })).toBe(true);
  });

  it("never initializes or changes an unmarked database", async () => {
    await client.executeMultiple("DROP TABLE runory_demo_instance; CREATE TABLE preserve_me(value TEXT); INSERT INTO preserve_me VALUES('untouched');");
    const before = (await client.execute("SELECT name,sql FROM sqlite_master ORDER BY name")).rows;
    await expect(getDemoSessionMetadata(env)).rejects.toBeInstanceOf(DemoUnavailableError);
    await expect(createDemoSession("owner", request, env)).rejects.toBeInstanceOf(DemoUnavailableError);
    expect((await client.execute("SELECT name,sql FROM sqlite_master ORDER BY name")).rows).toEqual(before);
    expect((await client.execute("SELECT value FROM preserve_me")).rows[0].value).toBe("untouched");
    expect(await count("saas_sessions")).toBe(0);
  });
});

describe("marker and identity boundaries", () => {
  it("returns only the fixed role metadata after read-only checks", async () => {
    const metadata = await getDemoSessionMetadata(env);
    expect(metadata).toMatchObject({ enabled: true, instanceId: instance, workspaceId: "ws_demo", workspaceSlug: "runory-demo", sessionTtlSeconds: 3600 });
    expect(metadata.roles.map(item => item.role)).toEqual([...DEMO_ROLE_ALIASES]);
    expect(JSON.stringify(metadata)).not.toMatch(/token|credential|email|userId/);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_audit_logs")).toBe(0);
  });

  it.each([
    "UPDATE runory_demo_instance SET status='provisioning'",
    "UPDATE runory_demo_instance SET instance_id='different-demo'",
    "UPDATE runory_demo_instance SET vercel_project_id='prj_customer'",
    "UPDATE runory_demo_instance SET workspace_id='ws_other'",
    "UPDATE runory_demo_instance SET role_users_json='{}'",
    "UPDATE saas_users SET status='disabled' WHERE id='usr_demo_viewer'",
    "UPDATE saas_users SET external_id='ordinary-owner' WHERE id='usr_demo_owner'",
    "UPDATE saas_users SET email='real@example.com' WHERE id='usr_demo_owner'",
    "UPDATE saas_organization_memberships SET role='owner' WHERE user_id='usr_demo_dispatcher'",
    "UPDATE saas_workspace_memberships SET role='admin' WHERE user_id='usr_demo_viewer'",
    "INSERT INTO saas_workspace_memberships VALUES('usr_demo_owner','ws_other','admin','active')",
    "INSERT INTO saas_organization_memberships VALUES('usr_demo_owner','org_other','owner','active')",
  ])("rejects a mismatched or broadened fixture without issuing a session: %s", async sql => {
    await client.execute(sql);
    await expect(getDemoSessionMetadata(env)).rejects.toBeInstanceOf(DemoUnavailableError);
    await expect(createDemoSession("owner", request, env)).rejects.toBeInstanceOf(DemoUnavailableError);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_rate_limit_buckets")).toBe(0);
  });
});

describe("ordinary short-lived Demo sessions", () => {
  it("issues a hashed one-hour session for every fixed role and keeps the token out of the audit", async () => {
    for (const role of DEMO_ROLE_ALIASES) {
      const result = await createDemoSession(role, request, env);
      expect(result).toMatchObject({ role, workspaceId: "ws_demo", redirectPath: "/w/runory-demo", principal: { userId: userIds[role] } });
      expect(result.sessionToken).toMatch(/^[a-f0-9]{64}$/);
      const row = (await client.execute({ sql: "SELECT * FROM saas_sessions WHERE token_hash=?", args: [digest(result.sessionToken)] })).rows[0];
      expect(row.user_id).toBe(userIds[role]);
      expect(row.status).toBe("active");
      expect(Date.parse(String(row.expires_at))-Date.parse(String(row.created_at))).toBe(DEMO_SESSION_TTL_SECONDS*1000);
      const evidence = JSON.stringify((await client.execute("SELECT * FROM saas_audit_logs")).rows);
      expect(evidence).not.toContain(result.sessionToken);
      expect(evidence).toContain('demo.session.create');
      expect(evidence).toContain('synthetic');
    }
    expect(await count("saas_users")).toBe(4);
    expect(await count("saas_sessions")).toBe(4);
  });

  it("revokes the current Demo session on role switch without revoking an unrelated account", async () => {
    const owner = await createDemoSession("owner", request, env);
    await createDemoSession("technician", { ...request, previousToken: owner.sessionToken }, env);
    expect((await client.execute({ sql: "SELECT status FROM saas_sessions WHERE token_hash=?", args: [digest(owner.sessionToken)] })).rows[0].status).toBe("revoked");
    const unrelatedToken = "f".repeat(64);
    await client.execute({ sql: "INSERT INTO saas_sessions(id,user_id,token_hash,status) VALUES('unrelated','other_user',?,'active')", args: [digest(unrelatedToken)] });
    await createDemoSession("viewer", { ...request, previousToken: unrelatedToken }, env);
    expect((await client.execute("SELECT status FROM saas_sessions WHERE id='unrelated'")).rows[0].status).toBe("active");
  });

  it("rejects unknown roles and throttles issuance before creating another session", async () => {
    await expect(createDemoSession("arbitrary-user" as never, request, env)).rejects.toBeInstanceOf(InvalidInputError);
    await createDemoSession("owner", request, env);
    await client.execute("UPDATE saas_rate_limit_buckets SET count=30");
    await expect(createDemoSession("viewer", request, env)).rejects.toBeInstanceOf(RateLimitError);
    expect(await count("saas_sessions")).toBe(1);
  });

  it("rolls back session issuance, revocation and counters if audit persistence fails", async () => {
    const previous = await createDemoSession("owner", request, env);
    await client.executeMultiple("CREATE TRIGGER fail_audit BEFORE INSERT ON saas_audit_logs BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    await expect(createDemoSession("viewer", { ...request, previousToken: previous.sessionToken }, env)).rejects.toBeInstanceOf(DemoUnavailableError);
    expect(await count("saas_sessions")).toBe(1);
    expect((await client.execute("SELECT status FROM saas_sessions")).rows[0].status).toBe("active");
    expect(Number((await client.execute("SELECT count FROM saas_rate_limit_buckets")).rows[0].count)).toBe(1);
  });
});
