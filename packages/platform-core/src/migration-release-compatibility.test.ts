import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "./db";
import { TABLES } from "./contracts";
import { getTableNamespacePrefixes } from "./platform-config";
import { loadMigrationFiles, runMigrations } from "./migrations";

const directory = mkdtempSync(join(tmpdir(), "runory-migration-compatibility-"));
const previousUrl = process.env.LIBSQL_URL;
const migrationsTable = `${getTableNamespacePrefixes().system}schema_migrations`;
let databaseNumber = 0;

function closeDatabase() {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
}

describe("0053 release compatibility", () => {
  beforeEach(async () => {
    closeDatabase();
    process.env.LIBSQL_URL = `file:${join(directory, `${++databaseNumber}.db`)}`;
    // Isolate 0053's real DDL and migration runner from unrelated migrations.
    // These are the legacy columns used by its backfill, with real old events.
    await db.execute(`CREATE TABLE ${TABLES.workflowInstances} (id TEXT PRIMARY KEY)`);
    await db.execute(`CREATE TABLE ${TABLES.workflowEvents}
      (instance_id TEXT, sequence INTEGER, UNIQUE(instance_id, sequence))`);
    await db.execute(`INSERT INTO ${TABLES.workflowInstances} VALUES ('existing'), ('empty')`);
    await db.execute(`INSERT INTO ${TABLES.workflowEvents} VALUES ('existing', 1)`);
    await db.execute(`CREATE TABLE ${migrationsTable}
      (version TEXT PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL)`);
    await db.batch(loadMigrationFiles().filter(file => file.version !== "0053").map(file => ({
      sql: `INSERT INTO ${migrationsTable} VALUES (?, ?, ?, ?)`,
      args: [file.version, file.name, file.checksum, "2026-12-11T00:00:00.000Z"],
    })), "write");
  });
  afterEach(closeDatabase);
  afterAll(() => {
    if (previousUrl === undefined) delete process.env.LIBSQL_URL;
    else process.env.LIBSQL_URL = previousUrl;
    rmSync(directory, { recursive: true, force: true });
  });

  it("backfills legacy events and records the completed migration", async () => {
    const result = await runMigrations();
    expect(result.applied.map(file => file.version)).toEqual(["0053"]);
    expect((await db.execute(`SELECT id, next_event_sequence FROM ${TABLES.workflowInstances} ORDER BY id`)).rows)
      .toEqual([{ id: "empty", next_event_sequence: 1 }, { id: "existing", next_event_sequence: 2 }]);
    expect((await db.execute(`SELECT version FROM ${migrationsTable} WHERE version='0053'`)).rows)
      .toEqual([{ version: "0053" }]);
  });

  it("rolls back DDL and backfill if the migration receipt fails, then retries cleanly", async () => {
    await db.execute(`CREATE TRIGGER reject_0053 BEFORE INSERT ON ${migrationsTable}
      WHEN NEW.version='0053' BEGIN SELECT RAISE(ABORT, 'injected migration receipt failure'); END`);
    await expect(runMigrations()).rejects.toThrow("injected migration receipt failure");
    expect((await db.execute(`PRAGMA table_info(${TABLES.workflowInstances})`)).rows.map(row => row.name))
      .not.toContain("next_event_sequence");
    expect((await db.execute(`PRAGMA table_info(${TABLES.workflowEvents})`)).rows.map(row => row.name))
      .not.toContain("dedupe_key");
    expect((await db.execute({
      sql: "SELECT name FROM sqlite_master WHERE name IN (?, ?)",
      args: [TABLES.scheduledJobLeases, "idx_wf_events_dedupe_key"],
    })).rows).toEqual([]);
    expect((await db.execute(`SELECT version FROM ${migrationsTable} WHERE version='0053'`)).rows).toEqual([]);
    expect((await db.execute(`SELECT * FROM ${TABLES.workflowEvents}`)).rows)
      .toEqual([{ instance_id: "existing", sequence: 1 }]);

    await db.execute("DROP TRIGGER reject_0053");
    closeDatabase();
    await expect(runMigrations()).resolves.toMatchObject({ applied: [{ version: "0053" }] });
    expect((await db.execute(`SELECT next_event_sequence FROM ${TABLES.workflowInstances} WHERE id='existing'`)).rows)
      .toEqual([{ next_event_sequence: 2 }]);
  });

  it.each([
    "e5c6694f76f2d0fe0d55419780a71e10556b52ec3df99dc19d33822ff930cb83",
    "061139834096ffc1067a1ad49a5df21fdcedd2dbc8a905fb48b36a42c3259af4",
  ])("accepts a completed historical 0053 without reapplying DDL (%s)", async (checksum) => {
    await runMigrations();
    await db.execute({ sql: `UPDATE ${migrationsTable} SET checksum=? WHERE version='0053'`, args: [checksum] });
    closeDatabase();
    const result = await runMigrations();
    expect(result.applied).toEqual([]);
    expect(result.checksumMismatches).toEqual([]);
    expect(result.skipped.map(file => file.version)).toContain("0053");
  });

  it("still rejects an unrecognized 0053 checksum", async () => {
    await runMigrations();
    await db.execute({ sql: `UPDATE ${migrationsTable} SET checksum=? WHERE version='0053'`, args: ["0".repeat(64)] });
    closeDatabase();
    await expect(runMigrations()).rejects.toThrow("Migration checksum mismatch");
  });
});
