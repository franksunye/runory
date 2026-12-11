import type { DatabaseBackup } from "../../../packages/platform-core/src/database-backup";

type Environment = Record<string, string | undefined>;
type BackupTable = DatabaseBackup["tables"][number];
const MAX_MIGRATION_ENTRIES = 200;
const SAFE_COMPONENT = /^[a-zA-Z0-9_-]+$/;
const BLOB_PREFIX = "vercel-blob-private:v1:";
const LOCAL_PREFIX = "local:v1:";

function migrationSummary(table: BackupTable | undefined) {
  const versionIndex = table?.columns.indexOf("version") ?? -1;
  const checksumIndex = table?.columns.indexOf("checksum") ?? -1;
  const schemaRecognized = versionIndex >= 0 && checksumIndex >= 0;
  const applied: Array<{ version: string; checksum: string }> = [];
  let unrecognizedRows = 0;
  for (const row of table?.rows ?? []) {
    const version = row[versionIndex];
    const checksum = row[checksumIndex];
    if (schemaRecognized && typeof version === "string" && /^\d{4}$/.test(version)
      && typeof checksum === "string" && /^[a-f0-9]{64}$/i.test(checksum)) {
      applied.push({ version, checksum });
    } else {
      unrecognizedRows++;
    }
  }
  applied.sort((a, b) => a.version.localeCompare(b.version));
  return {
    tableFound: Boolean(table),
    schemaRecognized,
    totalRows: table?.rows.length ?? 0,
    applied: applied.slice(0, MAX_MIGRATION_ENTRIES),
    unrecognizedRows,
    omittedRows: Math.max(0, applied.length - MAX_MIGRATION_ENTRIES),
  };
}

function attachmentKind(workspace: unknown, reference: unknown): "privateBlob" | "legacyLocal" | "unknown" {
  if (typeof workspace !== "string" || !SAFE_COMPONENT.test(workspace) || typeof reference !== "string") {
    return "unknown";
  }
  // Match attachment-storage.ts's persisted-reference parser without importing
  // the application/runtime. The download route reads storage_path, not storage_key.
  if (reference.startsWith(BLOB_PREFIX)) {
    const parts = reference.slice(BLOB_PREFIX.length).split("/");
    return parts.length === 3 && parts[1] === workspace && SAFE_COMPONENT.test(parts[2])
      && /^[a-zA-Z0-9]+$/.test(parts[0].replace(/^store_/, "")) ? "privateBlob" : "unknown";
  }
  const pathname = reference.startsWith(LOCAL_PREFIX) ? reference.slice(LOCAL_PREFIX.length) : reference;
  const parts = pathname.split("/");
  return parts.length === 2 && parts[0] === workspace && SAFE_COMPONENT.test(parts[1]) ? "legacyLocal" : "unknown";
}

function attachmentSummary(table: BackupTable | undefined) {
  const workspaceIndex = table?.columns.indexOf("workspace_id") ?? -1;
  const referenceIndex = table?.columns.indexOf("storage_path") ?? -1;
  const schemaRecognized = workspaceIndex >= 0 && referenceIndex >= 0;
  const counts = { privateBlob: 0, legacyLocal: 0, unknown: 0 };
  for (const row of table?.rows ?? []) {
    counts[schemaRecognized ? attachmentKind(row[workspaceIndex], row[referenceIndex]) : "unknown"]++;
  }
  return {
    tableFound: Boolean(table),
    schemaRecognized,
    totalRows: table?.rows.length ?? 0,
    ...counts,
    attachmentBytesVerified: false,
  };
}

/**
 * A bounded, allowlisted summary of the already captured pre-migration snapshot.
 * No connections, runtime imports, paths, identifiers or business values escape.
 * Missing/unrecognized data is diagnostic only, never a new release gate.
 */
export function summarizeReleaseBackupPreflight(backup: DatabaseBackup, env: Environment = {}) {
  // Keep exact namespace/fallback order aligned with platform-config.ts and
  // migrations.ts. Do not guess tables by suffix: business tables can share it.
  const legacyPrefix = env.PLATFORM_TABLE_PREFIX ?? env.RUNORY_TABLE_PREFIX ?? "platform_";
  const migrationNames = [
    `${env.SYSTEM_TABLE_PREFIX ?? "sys_"}schema_migrations`,
    `${legacyPrefix}schema_migrations`,
    "platform_schema_migrations",
    "runory_schema_migrations",
  ];
  const migrations = migrationNames.map(name => backup.tables.find(table => table.name === name)).find(Boolean);
  const attachments = backup.tables.find(table => table.name === `${env.RUNORY_RUNTIME_TABLE_PREFIX ?? "runory_runtime_"}attachments`);
  return { migrations: migrationSummary(migrations), attachments: attachmentSummary(attachments) };
}
