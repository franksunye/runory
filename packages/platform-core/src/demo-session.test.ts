import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createDemoSession, getDemoSessionMetadata, isDemoDeploymentConfigured, DemoUnavailableError,
  isDemoWorkspaceIdentity,
  DEMO_AVATAR_URLS, DEMO_DISPLAY_NAMES, DEMO_PROJECT_ID, DEMO_ROLE_ALIASES, DEMO_SESSION_TTL_SECONDS,
} from "./demo-session";
import { InvalidInputError, RateLimitError } from "./context";

let directory: string;
let client: Client;
let env: Record<string, string | undefined>;
const instance = "runory-demo-test";
const userIds = Object.fromEntries(DEMO_ROLE_ALIASES.map(role => [role, `usr_demo_${role}`]));
const legacyNames = {
  owner: "Alex Morgan · Demo Owner", dispatcher: "Lisa Wang · Demo Dispatcher",
  technician: "David Park · Demo Technician", viewer: "Demo Viewer",
};
const roleDestinations = {
  owner: "/w/runory-demo/work-orders", dispatcher: "/w/runory-demo/calls",
  technician: "/w/runory-demo/my-work", viewer: "/w/runory-demo/companies",
};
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
    CREATE TABLE saas_users(id TEXT PRIMARY KEY,external_id TEXT,email TEXT,display_name TEXT,status TEXT,avatar_url TEXT,updated_at TEXT);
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
      { sql: "INSERT INTO saas_users(id,external_id,email,display_name,status,updated_at) VALUES(?,?,?,?,'active','2026-01-01T00:00:00.000Z')",
        args: [userIds[role], `demo:${instance}:${role}`, `${role}@runory.invalid`, legacyNames[role]] },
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
  it("allows maintenance identity checks only for the four validated users in this workspace", async () => {
    for (const role of DEMO_ROLE_ALIASES) expect(await isDemoWorkspaceIdentity(userIds[role], "ws_demo", env)).toBe(true);
    expect(await isDemoWorkspaceIdentity("ordinary-owner", "ws_demo", env)).toBe(false);
    expect(await isDemoWorkspaceIdentity(userIds.owner, "ws_other", env)).toBe(false);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_audit_logs")).toBe(0);
  });

  it("projects current, pending and stale operating dates without changing existing data", async () => {
    env.RUNORY_DEMO_SHOWCASE_VERSION = "acme-operations-v2";
    const today = new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0, 10);
    await client.executeMultiple(`CREATE TABLE runory_demo_showcase(version TEXT PRIMARY KEY,instance_id TEXT,workspace_id TEXT,status TEXT,showcase_date TEXT);
      CREATE TABLE runory_demo_operating_window(version TEXT,instance_id TEXT,workspace_id TEXT,business_timezone TEXT,
        initial_date TEXT,last_completed_date TEXT,completed_at TEXT,lease TEXT,lease_expires_at INTEGER);`);
    await client.execute({ sql: "INSERT INTO runory_demo_showcase VALUES('acme-operations-v2',?,'ws_demo','ready','2026-12-12')", args: [instance] });
    await client.execute({ sql: "INSERT INTO runory_demo_operating_window VALUES('acme-operations-v2',?,'ws_demo','Asia/Shanghai','2026-12-12',?,?,NULL,NULL)", args: [instance, today, new Date().toISOString()] });
    const before = (await client.execute("SELECT * FROM runory_demo_operating_window")).rows;
    expect(await getDemoSessionMetadata(env)).toMatchObject({ showcaseDate: today, freshness: { status: "current", businessDate: today, timeZone: "Asia/Shanghai" } });
    expect((await client.execute("SELECT * FROM runory_demo_operating_window")).rows).toEqual(before);
    await client.execute({ sql: "UPDATE runory_demo_operating_window SET last_completed_date='2026-01-01',lease='active',lease_expires_at=?", args: [Date.now() + 60_000] });
    expect(await getDemoSessionMetadata(env)).toMatchObject({ showcaseDate: "2026-01-01", freshness: { status: "refreshing" } });
    await client.execute("UPDATE runory_demo_operating_window SET lease_expires_at=1");
    expect(await getDemoSessionMetadata(env)).toMatchObject({ freshness: { status: "stale" } });
    await client.execute("UPDATE runory_demo_operating_window SET workspace_id='other'");
    expect(await getDemoSessionMetadata(env)).not.toHaveProperty("freshness");
    expect(await count("saas_audit_logs")).toBe(0);
  });
  it("returns only the fixed role metadata after read-only checks", async () => {
    const usersBefore = (await client.execute("SELECT * FROM saas_users ORDER BY id")).rows;
    const metadata = await getDemoSessionMetadata(env);
    expect(metadata).toMatchObject({ enabled: true, instanceId: instance, workspaceId: "ws_demo", workspaceSlug: "runory-demo", sessionTtlSeconds: 3600 });
    expect(metadata.roles.map(item => item.role)).toEqual([...DEMO_ROLE_ALIASES]);
    for (const role of metadata.roles) {
      expect(role).toMatchObject({ displayName: legacyNames[role.role], avatarUrl: DEMO_AVATAR_URLS[role.role], redirectPath: roleDestinations[role.role] });
    }
    expect(JSON.stringify(metadata)).not.toMatch(/token|credential|email|userId/);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_audit_logs")).toBe(0);
    expect((await client.execute("SELECT * FROM saas_users ORDER BY id")).rows).toEqual(usersBefore);
    expect(metadata).not.toHaveProperty("showcaseDate");
  });

  it("returns an optional showcase date only from a ready receipt for this exact instance and workspace", async () => {
    await client.executeMultiple(`CREATE TABLE runory_demo_showcase(version TEXT PRIMARY KEY,instance_id TEXT,workspace_id TEXT,status TEXT,showcase_date TEXT);
      UPDATE saas_workspaces SET name='Acme Service Co.' WHERE id='ws_demo';`);
    await client.execute({ sql: "INSERT INTO runory_demo_showcase VALUES('acme-service-v1',?,'ws_demo','ready','2026-12-12')", args: [instance] });
    const before = (await client.execute("SELECT * FROM runory_demo_showcase")).rows;
    expect(await getDemoSessionMetadata(env)).toMatchObject({ workspaceName: "Acme Service Co.", showcaseDate: "2026-12-12" });
    expect((await client.execute("SELECT * FROM runory_demo_showcase")).rows).toEqual(before);
    for (const sql of [
      "UPDATE runory_demo_showcase SET status='running'",
      "UPDATE runory_demo_showcase SET status='ready',instance_id='other_instance'",
      `UPDATE runory_demo_showcase SET instance_id='${instance}',workspace_id='ws_other'`,
      "UPDATE runory_demo_showcase SET workspace_id='ws_demo',version='other-version'",
      "UPDATE runory_demo_showcase SET version='acme-service-v1',showcase_date='2026-02-30'",
      "UPDATE runory_demo_showcase SET showcase_date='2026-12-12?redirect=outside'",
    ]) {
      await client.execute(sql);
      expect(await getDemoSessionMetadata(env)).not.toHaveProperty("showcaseDate");
    }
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
    const usersBefore = (await client.execute("SELECT * FROM saas_users ORDER BY id")).rows;
    await expect(getDemoSessionMetadata(env)).rejects.toBeInstanceOf(DemoUnavailableError);
    await expect(createDemoSession("owner", request, env)).rejects.toBeInstanceOf(DemoUnavailableError);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_rate_limit_buckets")).toBe(0);
    expect(await count("saas_audit_logs")).toBe(0);
    expect((await client.execute("SELECT * FROM saas_users ORDER BY id")).rows).toEqual(usersBefore);
  });
});

describe("fixed Demo identity presentation", () => {
  it("persists portraits and exact legacy-name cleanup through normal session entry, once", async () => {
    await client.executeMultiple("CREATE TABLE business_records(id TEXT PRIMARY KEY,title TEXT); INSERT INTO business_records VALUES('kept','Reviewed field record');");
    const result = await createDemoSession("owner", request, env);
    expect(result.principal).toEqual({ userId: userIds.owner, displayName: DEMO_DISPLAY_NAMES.owner });
    const profiles = (await client.execute("SELECT id,display_name,avatar_url,updated_at FROM saas_users ORDER BY id")).rows;
    for (const role of DEMO_ROLE_ALIASES) {
      expect(profiles.find(row => row.id === userIds[role])).toMatchObject({ display_name: DEMO_DISPLAY_NAMES[role], avatar_url: DEMO_AVATAR_URLS[role] });
    }
    const audits = (await client.execute("SELECT * FROM saas_audit_logs WHERE action='demo.profile.initialize'")).rows;
    expect(audits).toHaveLength(4);
    for (const role of DEMO_ROLE_ALIASES) {
      const audit = audits.find(row => row.entity_id === userIds[role])!;
      expect(audit).toMatchObject({ workspace_id: "ws_demo", actor_type: "system", actor_id: `demo:${instance}`, entity_type: "user" });
      expect(JSON.parse(String(audit.after_json))).toEqual({ instanceId: instance, role, avatarUrl: DEMO_AVATAR_URLS[role], displayName: DEMO_DISPLAY_NAMES[role], synthetic: true });
    }
    await createDemoSession("dispatcher", request, env);
    expect((await client.execute("SELECT id,display_name,avatar_url,updated_at FROM saas_users ORDER BY id")).rows).toEqual(profiles);
    expect((await client.execute("SELECT * FROM saas_audit_logs WHERE action='demo.profile.initialize'")).rows).toEqual(audits);
    expect((await client.execute("SELECT * FROM business_records")).rows).toEqual([{ id: "kept", title: "Reviewed field record" }]);
    const metadata = await getDemoSessionMetadata(env);
    for (const role of metadata.roles) expect(role).toMatchObject({ displayName: DEMO_DISPLAY_NAMES[role.role], avatarUrl: DEMO_AVATAR_URLS[role.role] });
  });

  it("preserves customized profile fields independently and never matches other accounts by name", async () => {
    await client.executeMultiple(`
      UPDATE saas_users SET avatar_url='/uploads/custom-owner.png' WHERE id='usr_demo_owner';
      UPDATE saas_users SET display_name='Jordan Dispatcher' WHERE id='usr_demo_dispatcher';
      UPDATE saas_users SET avatar_url='/uploads/custom-viewer.png',display_name='Review Team' WHERE id='usr_demo_viewer';
      UPDATE saas_users SET avatar_url='   ' WHERE id='usr_demo_technician';
    `);
    await client.execute({ sql: "INSERT INTO saas_users(id,external_id,email,display_name,status,updated_at) VALUES('ordinary_user','ordinary_owner','ordinary@example.com',?,'active','unchanged')", args: [legacyNames.owner] });
    const before = (await client.execute("SELECT * FROM saas_users WHERE id IN ('ordinary_user','usr_demo_viewer') ORDER BY id")).rows;
    const metadataBefore = await getDemoSessionMetadata(env);
    expect(metadataBefore.roles.find(role => role.role === "viewer")).toMatchObject({ displayName: "Review Team", avatarUrl: "/uploads/custom-viewer.png" });
    await createDemoSession("technician", request, env);
    expect((await client.execute("SELECT * FROM saas_users WHERE id IN ('ordinary_user','usr_demo_viewer') ORDER BY id")).rows).toEqual(before);
    expect((await client.execute("SELECT display_name,avatar_url FROM saas_users WHERE id='usr_demo_owner'")).rows[0])
      .toEqual({ display_name: DEMO_DISPLAY_NAMES.owner, avatar_url: "/uploads/custom-owner.png" });
    expect((await client.execute("SELECT display_name,avatar_url FROM saas_users WHERE id='usr_demo_dispatcher'")).rows[0])
      .toEqual({ display_name: "Jordan Dispatcher", avatar_url: DEMO_AVATAR_URLS.dispatcher });
    expect((await client.execute("SELECT avatar_url FROM saas_users WHERE id='usr_demo_technician'")).rows[0].avatar_url).toBe(DEMO_AVATAR_URLS.technician);
    expect((await client.execute("SELECT entity_id FROM saas_audit_logs WHERE action='demo.profile.initialize'")).rows).toHaveLength(3);
  });

  it("rolls back profile initialization, its audit and issuance if any audit write fails", async () => {
    const before = (await client.execute("SELECT * FROM saas_users ORDER BY id")).rows;
    await client.executeMultiple("CREATE TRIGGER fail_profile_audit BEFORE INSERT ON saas_audit_logs WHEN NEW.entity_id='usr_demo_dispatcher' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    await expect(createDemoSession("owner", request, env)).rejects.toBeInstanceOf(DemoUnavailableError);
    expect((await client.execute("SELECT * FROM saas_users ORDER BY id")).rows).toEqual(before);
    expect(await count("saas_audit_logs")).toBe(0);
    expect(await count("saas_sessions")).toBe(0);
    expect(await count("saas_rate_limit_buckets")).toBe(0);
  });
});

describe("record-derived Demo destinations", () => {
  async function handoffTables(withSoftDelete = true) {
    await client.executeMultiple(`
      CREATE TABLE runory_business_work_order(id TEXT,workspace_id TEXT${withSoftDelete ? ",deleted_at TEXT" : ""},PRIMARY KEY(id,workspace_id));
      CREATE TABLE runory_runtime_field_report_drafts(workspace_id TEXT,work_order_id TEXT,submission_id TEXT,prepared_at TEXT,report_id TEXT);
    `);
  }

  it("opens the latest unpublished handoff only when its real work order belongs to the marked workspace", async () => {
    await handoffTables();
    await client.executeMultiple(`
      INSERT INTO runory_business_work_order VALUES
        ('wo_handoff','ws_demo',NULL),('wo_old','ws_demo',NULL),('wo_published','ws_demo',NULL),
        ('wo_deleted','ws_demo','2026-01-01'),('wo_foreign','ws_other',NULL);
      INSERT INTO runory_runtime_field_report_drafts VALUES
        ('ws_demo','wo_handoff','submission_current','2026-12-12T10:00:00Z',NULL),
        ('ws_demo','wo_old','submission_old','2026-12-11T10:00:00Z',NULL),
        ('ws_demo','wo_published','submission_published','2026-12-13T10:00:00Z','report_1'),
        ('ws_demo','wo_missing','submission_missing','2026-12-14T10:00:00Z',NULL),
        ('ws_demo','wo_deleted','submission_deleted','2026-12-14T10:00:00Z',NULL),
        ('ws_demo','wo_foreign','submission_wrong_workspace','2026-12-14T10:00:00Z',NULL),
        ('ws_other','wo_foreign','submission_foreign','2026-12-15T10:00:00Z',NULL);
    `);
    const before = (await client.execute("SELECT * FROM runory_runtime_field_report_drafts")).rows;
    const metadata = await getDemoSessionMetadata(env);
    expect(metadata.roles.find(role => role.role === "owner")?.redirectPath).toBe("/w/runory-demo/work-orders/wo_handoff?tab=handoff");
    expect((await createDemoSession("owner", request, env)).redirectPath).toBe("/w/runory-demo/work-orders/wo_handoff?tab=handoff");
    expect((await client.execute("SELECT * FROM runory_runtime_field_report_drafts")).rows).toEqual(before);
  });

  it("uses a deterministic record when dates tie and also supports a schema without soft deletion", async () => {
    await handoffTables(false);
    await client.executeMultiple(`
      INSERT INTO runory_business_work_order VALUES('wo_b','ws_demo'),('wo_a','ws_demo');
      INSERT INTO runory_runtime_field_report_drafts VALUES
        ('ws_demo','wo_b','submission_b','2026-12-12T10:00:00Z',NULL),
        ('ws_demo','wo_a','submission_a','2026-12-12T10:00:00Z',NULL);
    `);
    expect((await createDemoSession("owner", request, env)).redirectPath).toBe("/w/runory-demo/work-orders/wo_a?tab=handoff");
  });

  it("falls back without creating tables or accepting a record ID as an arbitrary route", async () => {
    const schemaBefore = (await client.execute("SELECT name,sql FROM sqlite_master ORDER BY name")).rows;
    expect((await getDemoSessionMetadata(env)).roles.find(role => role.role === "owner")?.redirectPath).toBe(roleDestinations.owner);
    expect((await client.execute("SELECT name,sql FROM sqlite_master ORDER BY name")).rows).toEqual(schemaBefore);
    await handoffTables();
    expect((await getDemoSessionMetadata(env)).roles.find(role => role.role === "owner")?.redirectPath).toBe(roleDestinations.owner);
    await client.executeMultiple(`
      INSERT INTO runory_business_work_order VALUES('../../outside','ws_demo',NULL);
      INSERT INTO runory_runtime_field_report_drafts VALUES('ws_demo','../../outside','submission_bad','2026-12-12',NULL);
    `);
    expect((await createDemoSession("owner", request, env)).redirectPath).toBe(roleDestinations.owner);
  });
});

describe("ordinary short-lived Demo sessions", () => {
  it("issues a hashed one-hour session for every fixed role and keeps the token out of the audit", async () => {
    for (const role of DEMO_ROLE_ALIASES) {
      const result = await createDemoSession(role, request, env);
      expect(result).toMatchObject({ role, workspaceId: "ws_demo", redirectPath: roleDestinations[role], principal: { userId: userIds[role], displayName: DEMO_DISPLAY_NAMES[role] } });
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
