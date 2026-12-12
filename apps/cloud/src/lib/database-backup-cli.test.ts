import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { gunzipSync } from "node:zlib";

let directory: string;
let sourcePath: string;
let outputPath: string;
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "runory-backup-cli-test-"));
  sourcePath = join(directory, "source.db");
  outputPath = join(directory, "snapshot.json.gz");
  const source = createClient({ url: `file:${sourcePath}` });
  try {
    await source.executeMultiple("CREATE TABLE synthetic_records (id TEXT PRIMARY KEY); INSERT INTO synthetic_records VALUES ('source-proof')");
  } finally { source.close(); }
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

function backup(env: Record<string, string>, source?: string) {
  return spawnSync(process.execPath, [
    "--import", "tsx", "scripts/database-backup.mts", "backup",
    ...(source ? ["--source", source] : []), "--output", outputPath,
  ], {
    cwd: resolve(__dirname, "../.."), encoding: "utf8", timeout: 10_000,
    env: { PATH: process.env.PATH, NODE_ENV: "test", ...env },
  });
}

describe("backup CLI connection selection", () => {
  it("reads the configured native local source without changing its bytes", async () => {
    const before = digest(await readFile(sourcePath));
    const result = backup({ TURSO_DATABASE_URL: `file:${sourcePath}` });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "PASS", sourceKind: "local", sourceWrites: false, tables: 1, rows: 1 });
    const archive = JSON.parse(gunzipSync(await readFile(outputPath)).toString("utf8"));
    expect(archive.tables[0].rows[0]).toEqual(["source-proof"]);
    expect(digest(await readFile(sourcePath))).toBe(before);
  });

  it("allows an explicit local source without using an unrelated incomplete remote configuration", () => {
    const result = backup({ LIBSQL_AUTH_TOKEN: "unused-synthetic-token" }, `file:${sourcePath}`);
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ status: "PASS", sourceKind: "local" });
  });

  it("refuses to send a configured source credential to another explicit remote URL", () => {
    const result = backup({
      TURSO_DATABASE_URL: "libsql://configured.invalid", TURSO_AUTH_TOKEN: "never-print-synthetic-token",
    }, "libsql://unrelated.invalid");
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr.trim()).toBe("Explicit remote source must match the configured database URL");
    expect(existsSync(outputPath)).toBe(false);
  });

  it("does not silently create a default local source", () => {
    const result = backup({});
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("there is no implicit database");
    expect(existsSync(outputPath)).toBe(false);
  });
});
