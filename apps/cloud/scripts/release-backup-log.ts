import type { runReleaseBackup } from "./release-backup-gate";

type BackupResult = Awaited<ReturnType<typeof runReleaseBackup>>;
// Receipts contain only a four-digit version and a 64-character checksum.
// Ten per line keeps each inventory JSON below 1,500 characters, including its
// operation/commit/batch envelope, and below the connector's string limit.
const MIGRATIONS_PER_LINE = 10;

/** Format the existing safe result; never read the database or backup archive. */
export function formatReleaseBackupLogs(result: BackupResult): string[] {
  if (result.status === "SKIPPED") {
    return [JSON.stringify({ operation: "release-database-backup", ...result })];
  }

  const { preflight, ...summary } = result;
  const { applied, ...migrationSummary } = preflight.migrations;
  const batchCount = Math.ceil(applied.length / MIGRATIONS_PER_LINE);
  const lines = [
    // Preserve the existing PASS identity, counts, hashes and recovery flags.
    JSON.stringify({ operation: "release-database-backup", ...summary }),
    JSON.stringify({
      operation: "release-database-backup-preflight",
      status: result.status,
      commit: result.commit,
      preflight: {
        migrations: { ...migrationSummary, inventoryEntries: applied.length, inventoryBatches: batchCount },
        attachments: preflight.attachments,
      },
    }),
  ];
  for (let index = 0; index < batchCount; index++) {
    lines.push(JSON.stringify({
      operation: "release-database-backup-migrations",
      status: result.status,
      commit: result.commit,
      batch: index + 1,
      batchCount,
      applied: applied.slice(index * MIGRATIONS_PER_LINE, (index + 1) * MIGRATIONS_PER_LINE),
    }));
  }
  return lines;
}
