import { describe, expect, it } from "vitest";
import type { DatabaseBackup } from "../../../../packages/platform-core/src/database-backup";
import { summarizeReleaseBackupPreflight } from "../../scripts/release-backup-preflight";

const checksum = "a".repeat(64);
const snapshot = (tables: DatabaseBackup["tables"]): DatabaseBackup => ({
  format: "runory.database-backup/v1", createdAt: "2026-12-11T00:00:00.000Z",
  schema: [], tables, schemaChecksum: checksum, dataChecksum: checksum, checksum,
});

describe("release backup preflight summary", () => {
  it("classifies actual storage_path references without logging paths, IDs, secrets or other columns", () => {
    const workspace = "private-workspace-id";
    const id = "private-attachment-id";
    const backup = snapshot([
      {
        name: "sys_schema_migrations", columns: ["name", "checksum", "version", "applied_at"],
        rows: [["never-log-migration-name", checksum, "0053", "private-timestamp"], ["other", checksum, "0001", null]],
      },
      {
        name: "runory_runtime_attachments", columns: ["id", "storage_path", "workspace_id", "storage_key", "deleted_at"],
        rows: [
          [id, `vercel-blob-private:v1:store_SecretStore/${workspace}/${id}`, workspace, "never-log-storage-key", null],
          [id, `local:v1:${workspace}/${id}`, workspace, "never-log-storage-key", null],
          [id, `${workspace}/${id}`, workspace, "never-log-storage-key", "deleted-but-still-counted"],
          [id, `vercel-blob-private:v1:SecretStore/another-workspace/${id}`, workspace, null, null],
          [id, `vercel-blob-private:v1:invalid-store/${workspace}/${id}`, workspace, null, null],
          [id, `local:v1:${workspace}/../private-file`, workspace, null, null],
          [id, "https://private.example/secret-token", workspace, null, null],
          [id, null, workspace, `${workspace}/${id}`, null],
        ],
      },
      { name: "business_records", columns: ["note"], rows: [["never-log-business-data"]] },
    ]);
    const before = JSON.stringify(backup);
    const result = summarizeReleaseBackupPreflight(backup, { LIBSQL_AUTH_TOKEN: "never-log-secret" });
    expect(result.migrations).toEqual({
      tableFound: true, schemaRecognized: true, totalRows: 2,
      applied: [{ version: "0001", checksum }, { version: "0053", checksum }], unrecognizedRows: 0, omittedRows: 0,
    });
    expect(result.attachments).toEqual({
      tableFound: true, schemaRecognized: true, totalRows: 8,
      privateBlob: 1, legacyLocal: 2, unknown: 5, attachmentBytesVerified: false,
    });
    expect(JSON.stringify(result)).not.toMatch(/private-|never-log|SecretStore|secret-token|deleted-but|storage_key|storage_path/);
    expect(JSON.stringify(backup)).toBe(before);
  });

  it("uses configured namespaces and the same migration legacy fallback without suffix guessing", () => {
    const backup = snapshot([
      { name: "old_schema_migrations", columns: ["version", "checksum"], rows: [["0001", checksum]] },
      { name: "custom_attachments", columns: ["workspace_id", "storage_path"], rows: [["ws", "ws/file"]] },
      { name: "business_attachments", columns: ["workspace_id", "storage_path"], rows: [["ws", "ws/ignored"]] },
    ]);
    const result = summarizeReleaseBackupPreflight(backup, {
      SYSTEM_TABLE_PREFIX: "custom_sys_", RUNORY_RUNTIME_TABLE_PREFIX: "custom_", RUNORY_TABLE_PREFIX: "old_",
    });
    expect(result.migrations.applied).toEqual([{ version: "0001", checksum }]);
    expect(result.attachments).toMatchObject({ totalRows: 1, legacyLocal: 1 });
    expect(summarizeReleaseBackupPreflight(backup).attachments.tableFound).toBe(false);
    backup.tables.push({ name: "custom_sys_schema_migrations", columns: ["version", "checksum"], rows: [["0053", checksum]] });
    expect(summarizeReleaseBackupPreflight(backup, { SYSTEM_TABLE_PREFIX: "custom_sys_", RUNORY_TABLE_PREFIX: "old_" }).migrations.applied)
      .toEqual([{ version: "0053", checksum }]);
  });

  it("distinguishes missing tables and unrecognized columns from an empty recognized table", () => {
    const missing = summarizeReleaseBackupPreflight(snapshot([]));
    expect(missing.attachments).toMatchObject({ tableFound: false, schemaRecognized: false, totalRows: 0 });
    expect(missing.migrations).toMatchObject({ tableFound: false, schemaRecognized: false, totalRows: 0 });
    const result = summarizeReleaseBackupPreflight(snapshot([
      { name: "sys_schema_migrations", columns: ["id"], rows: [["never-log-secret"]] },
      { name: "runory_runtime_attachments", columns: ["workspace_id", "storage_key"], rows: [["ws", "ws/private-path"]] },
    ]));
    expect(result.attachments).toMatchObject({ tableFound: true, schemaRecognized: false, totalRows: 1, unknown: 1, legacyLocal: 0 });
    expect(result.migrations).toMatchObject({ tableFound: true, schemaRecognized: false, applied: [], unrecognizedRows: 1 });
    expect(JSON.stringify(result)).not.toMatch(/never-log|private-path/);
    const empty = summarizeReleaseBackupPreflight(snapshot([
      { name: "runory_runtime_attachments", columns: ["workspace_id", "storage_path"], rows: [] },
    ]));
    expect(empty.attachments).toMatchObject({ tableFound: true, schemaRecognized: true, totalRows: 0, unknown: 0 });
  });

  it("bounds migration output and counts malformed receipts without disclosing their values", () => {
    const rows: DatabaseBackup["tables"][number]["rows"] = Array.from({ length: 201 }, (_, index) => [String(index + 1).padStart(4, "0"), checksum]);
    rows.push(["never-log-token", checksum], ["0053", "never-log-secret"], [null, null]);
    const result = summarizeReleaseBackupPreflight(snapshot([{ name: "sys_schema_migrations", columns: ["version", "checksum"], rows }]));
    expect(result.migrations).toMatchObject({ totalRows: 204, unrecognizedRows: 3, omittedRows: 1 });
    expect(result.migrations.applied).toHaveLength(200);
    expect(JSON.stringify(result)).not.toMatch(/never-log/);
  });
});
