import { createClient, type Client, type InValue } from "@libsql/client";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getDemoSessionMetadata: vi.fn(), isDemoDeploymentConfigured: vi.fn(), queryAll: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@runory/platform-core", () => ({
  ...mocks, TABLES: { resources: "test_resources" }, businessTable: (object: string) => `test_${object}`,
}));

import { enrichDemoTechnicianPortraits, readDemoTechnicianPortraits } from "./demo-technician-portraits";

const instanceId = "portraits_test_instance";
const workspaceId = "ws_demo_portraits";
const slugs = ["mia-torres", "owen-clarke", "elena-rossi", "marcus-reed"];
const resourceId = (slug: string) => `res_demo_${createHash("sha256").update(`${instanceId}:${slug}`).digest("hex").slice(0, 24)}`;
let client: Client;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("RUNORY_DEMO_INSTANCE_ID", instanceId);
  mocks.isDemoDeploymentConfigured.mockReturnValue(true);
  mocks.getDemoSessionMetadata.mockResolvedValue({ instanceId, workspaceId });
  client = createClient({ url: "file::memory:" });
  mocks.queryAll.mockImplementation(async (sql: string, args: InValue[]) => (await client.execute({ sql, args })).rows);
  await client.executeMultiple(`
    CREATE TABLE runory_demo_showcase(version TEXT,instance_id TEXT,workspace_id TEXT,status TEXT);
    CREATE TABLE runory_demo_showcase_records(version TEXT,instance_id TEXT,workspace_id TEXT,fixture_key TEXT,object_key TEXT,record_id TEXT);
    CREATE TABLE test_technician(id TEXT,workspace_id TEXT,resource_id TEXT,user_id TEXT);
    CREATE TABLE test_resources(id TEXT,workspace_id TEXT,resource_type TEXT,user_id TEXT);
  `);
  await client.execute({ sql: "INSERT INTO runory_demo_showcase VALUES('acme-service-v1',?,?,'ready')", args: [instanceId, workspaceId] });
  for (const slug of slugs) {
    await client.execute({ sql: "INSERT INTO runory_demo_showcase_records VALUES('acme-service-v1',?,?,?,'technician',?)",
      args: [instanceId, workspaceId, `technician:email:${slug}@runory.invalid`, `tech_${slug}`] });
    await client.execute({ sql: "INSERT INTO test_technician VALUES(?,?,?,NULL)", args: [`tech_${slug}`, workspaceId, resourceId(slug)] });
    await client.execute({ sql: "INSERT INTO test_resources VALUES(?,?,'technician',NULL)", args: [resourceId(slug), workspaceId] });
  }
});
afterEach(() => { client.close(); vi.unstubAllEnvs(); });

describe("bound Demo technician portraits", () => {
  it("returns the same four fixture portraits for planning and authorized technician records without writing", async () => {
    const before = (await client.execute("SELECT total_changes() AS count")).rows[0].count;
    const portraits = await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId));
    const records = slugs.map(slug => ({ id: `tech_${slug}`, resource_id: resourceId(slug), user_id: null, name: "Renamed fixture person" }));
    const enriched = await enrichDemoTechnicianPortraits(workspaceId, "technician", records);
    expect(portraits.size).toBe(4);
    for (const [index, slug] of slugs.entries()) {
      expect(portraits.get(resourceId(slug))).toEqual({ technicianId: `tech_${slug}`, avatarUrl: `/demo/portraits/${slug}.png` });
      expect(enriched[index]).toEqual({ ...records[index], avatar_url: `/demo/portraits/${slug}.png` });
    }
    expect((await client.execute("SELECT total_changes() AS count")).rows[0].count).toBe(before);
    expect(records.every(record => !("avatar_url" in record))).toBe(true);
  });

  it("reads only requested resources and cannot attach a fixture portrait by a copied name, email or resource ID", async () => {
    const mia = resourceId("mia-torres");
    expect([...await readDemoTechnicianPortraits(workspaceId, [mia])].map(([id]) => id)).toEqual([mia]);
    const copied = { id: "unrelated-technician", name: "Mia Torres", email: "mia-torres@runory.invalid", resource_id: mia, user_id: null };
    expect(await enrichDemoTechnicianPortraits(workspaceId, "technician", [copied])).toEqual([copied]);
    expect(await readDemoTechnicianPortraits(workspaceId, ["resource-with-same-name"])).toEqual(new Map());
  });

  it("skips ordinary workspaces and non-technician records before reading fixture metadata", async () => {
    mocks.isDemoDeploymentConfigured.mockReturnValue(false);
    expect(await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId))).toEqual(new Map());
    expect(mocks.getDemoSessionMetadata).not.toHaveBeenCalled();
    expect(mocks.queryAll).not.toHaveBeenCalled();
    mocks.isDemoDeploymentConfigured.mockReturnValue(true);
    const record = { id: "contact", resource_id: resourceId(slugs[0]) };
    expect(await enrichDemoTechnicianPortraits(workspaceId, "contact", [record])).toEqual([record]);
    expect(mocks.getDemoSessionMetadata).not.toHaveBeenCalled();
  });

  it("fails closed for an unverified instance or another workspace without querying their business rows", async () => {
    mocks.getDemoSessionMetadata.mockRejectedValueOnce(new Error("not ready"));
    expect(await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId))).toEqual(new Map());
    expect(await readDemoTechnicianPortraits("other-workspace", slugs.map(resourceId))).toEqual(new Map());
    mocks.getDemoSessionMetadata.mockResolvedValueOnce({ instanceId: "another-instance", workspaceId });
    expect(await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId))).toEqual(new Map());
    expect(mocks.queryAll).not.toHaveBeenCalled();
  });

  it.each([
    "UPDATE runory_demo_showcase SET status='pending'",
    "UPDATE runory_demo_showcase_records SET instance_id='another-instance'",
    "UPDATE runory_demo_showcase_records SET workspace_id='another-workspace'",
    "UPDATE runory_demo_showcase_records SET version='another-version'",
    "UPDATE test_technician SET workspace_id='another-workspace'",
    "UPDATE test_resources SET workspace_id='another-workspace'",
    "DELETE FROM test_technician",
    "UPDATE test_technician SET user_id='actual-user'",
    "UPDATE test_resources SET user_id='actual-user'",
  ])("requires a ready, matching fixture and unbound business resource: %s", async sql => {
    await client.execute(sql);
    expect(await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId))).toEqual(new Map());
  });

  it("rejects a technician record moved to another fixture's resource", async () => {
    await client.execute({ sql: "UPDATE test_technician SET resource_id=? WHERE id=?", args: [resourceId("owen-clarke"), "tech_mia-torres"] });
    const portraits = await readDemoTechnicianPortraits(workspaceId, [resourceId("mia-torres"), resourceId("owen-clarke")]);
    expect(portraits.size).toBe(1);
    expect(portraits.get(resourceId("owen-clarke"))?.technicianId).toBe("tech_owen-clarke");
  });

  it("retains custom/user portraits, linked users and deleted record projections", async () => {
    const record = { id: "tech_mia-torres", resource_id: resourceId("mia-torres"), user_id: null };
    for (const overridden of [
      { ...record, avatar_url: "/custom/mia.png" },
      { ...record, user_id_avatar_url: "/users/mia.png" },
      { ...record, user_id: "actual-user" },
      { ...record, deleted_at: "2026-12-12" },
    ]) expect(await enrichDemoTechnicianPortraits(workspaceId, "technician", [overridden])).toEqual([overridden]);
    expect(mocks.getDemoSessionMetadata).not.toHaveBeenCalled();
  });

  it("keeps initials when an older Demo has no showcase binding table", async () => {
    await client.execute("DROP TABLE runory_demo_showcase_records");
    expect(await readDemoTechnicianPortraits(workspaceId, slugs.map(resourceId))).toEqual(new Map());
  });
});
