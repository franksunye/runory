import { describe, expect, it } from "vitest";
import type { runReleaseBackup } from "../../scripts/release-backup-gate";
import { formatReleaseBackupLogs } from "../../scripts/release-backup-log";

const commit = "a".repeat(40);
const checksum = "b".repeat(64);
const passResult = (): Extract<Awaited<ReturnType<typeof runReleaseBackup>>, { status: "PASS" }> => ({
  status: "PASS", commit,
  // Exercise a full DNS-label-length store component and large finite counts.
  objectReference: `vercel-blob-private:v1:${"S".repeat(63)}/database-backups/${commit}/12345678-1234-1234-1234-123456789012.json.gz`,
  tables: Number.MAX_SAFE_INTEGER, rows: Number.MAX_SAFE_INTEGER,
  schemaChecksum: checksum, dataChecksum: checksum, archiveChecksum: checksum, gzipChecksum: checksum,
  appliedMigrations: 205, catalogItems: Number.MAX_SAFE_INTEGER,
  catalogVersions: Number.MAX_SAFE_INTEGER, installations: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER,
  sourceWrites: false, reopenedAndVerified: true, remoteReadbackVerified: true,
  attachmentBytesIncluded: false, providerDisasterRecoveryVerified: false,
  preflight: {
    migrations: {
      tableFound: true, schemaRecognized: true, totalRows: 205, unrecognizedRows: 3, omittedRows: 2,
      applied: Array.from({ length: 200 }, (_, index) => ({ version: String(index + 1).padStart(4, "0"), checksum })),
    },
    attachments: {
      tableFound: true, schemaRecognized: true, totalRows: 10,
      privateBlob: 2, legacyLocal: 7, unknown: 1, attachmentBytesVerified: false,
    },
  },
});

describe("release backup JSON lines", () => {
  it("keeps every migration, count and recovery flag in independently parseable short lines", () => {
    const result = passResult();
    const before = JSON.stringify(result);
    const lines = formatReleaseBackupLogs(result);
    expect(lines.every(line => line.length <= 1500 && Buffer.byteLength(line, "utf8") <= 1500)).toBe(true);
    const [summary, preflight, ...batches] = lines.map(line => JSON.parse(line));
    const { preflight: originalPreflight, ...originalSummary } = result;
    expect(summary).toEqual({ operation: "release-database-backup", ...originalSummary });
    expect(preflight).toEqual({
      operation: "release-database-backup-preflight", status: "PASS", commit,
      preflight: {
        migrations: {
          tableFound: true, schemaRecognized: true, totalRows: 205,
          unrecognizedRows: 3, omittedRows: 2, inventoryEntries: 200, inventoryBatches: 20,
        },
        attachments: originalPreflight.attachments,
      },
    });
    expect(batches).toHaveLength(20);
    expect(batches.flatMap(batch => batch.applied)).toEqual(originalPreflight.migrations.applied);
    batches.forEach((batch, index) => {
      expect(batch).toMatchObject({ operation: "release-database-backup-migrations", status: "PASS", commit, batch: index + 1, batchCount: 20 });
      expect(batch.applied).toHaveLength(10);
    });
    expect(JSON.stringify(result)).toBe(before);
  });

  it("reports an empty inventory without manufacturing a migration batch", () => {
    const result = passResult();
    result.preflight.migrations = { tableFound: false, schemaRecognized: false, totalRows: 0, applied: [], unrecognizedRows: 0, omittedRows: 0 };
    const lines = formatReleaseBackupLogs(result).map(line => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[1].preflight.migrations).toMatchObject({ tableFound: false, totalRows: 0, inventoryEntries: 0, inventoryBatches: 0 });
    expect(lines[1].preflight.attachments).toEqual(result.preflight.attachments);
  });

  it("preserves the single-line SKIPPED diagnostic", () => {
    expect(formatReleaseBackupLogs({ status: "SKIPPED" })).toEqual([
      JSON.stringify({ operation: "release-database-backup", status: "SKIPPED" }),
    ]);
  });
});
