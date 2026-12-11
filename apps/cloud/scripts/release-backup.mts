#!/usr/bin/env node
import { ReleaseBackupError, runReleaseBackup } from "./release-backup-gate";
import { formatReleaseBackupLogs } from "./release-backup-log";

try {
  const result = await runReleaseBackup();
  for (const line of formatReleaseBackupLogs(result)) console.log(line);
} catch (error) {
  console.error(JSON.stringify({
    operation: "release-database-backup",
    status: "FAIL",
    stage: error instanceof ReleaseBackupError ? error.stage : "unknown",
    ...(error instanceof ReleaseBackupError && error.objectReference
      ? { objectReference: error.objectReference }
      : {}),
  }));
  process.exitCode = 1;
}
