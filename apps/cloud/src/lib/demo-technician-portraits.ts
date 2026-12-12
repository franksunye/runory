import "server-only";

import { createHash } from "node:crypto";
import { businessTable, getDemoSessionMetadata, isDemoDeploymentConfigured, queryAll, TABLES } from "@runory/platform-core";

const SHOWCASE_VERSION = "acme-service-v1";
const PORTRAITS = ["mia-torres", "owen-clarke", "elena-rossi", "marcus-reed"] as const;

interface DemoTechnicianPortrait {
  technicianId: string;
  avatarUrl: string;
}

/** Read-only presentation for the four bound, schedule-only Demo technicians.
 * Callers must supply resource IDs from their normal permission-filtered read.
 * A display name or email alone never identifies a fixture, and no login user
 * is created or inferred from a portrait. Ordinary workspaces skip this path.
 */
export async function readDemoTechnicianPortraits(
  workspaceId: string,
  resourceIds: readonly string[],
): Promise<Map<string, DemoTechnicianPortrait>> {
  const result = new Map<string, DemoTechnicianPortrait>();
  if (!resourceIds.length || !isDemoDeploymentConfigured()) return result;

  try {
    // This validates the dedicated project, ready instance and four real role
    // identities without provisioning, migrations or profile repair.
    const metadata = await getDemoSessionMetadata();
    if (metadata.workspaceId !== workspaceId || metadata.instanceId !== process.env.RUNORY_DEMO_INSTANCE_ID) return result;

    const requestedIds = new Set(resourceIds);
    const expected = new Map<string, { resourceId: string; avatarUrl: string }>(PORTRAITS.map(slug => {
      const resourceId = `res_demo_${createHash("sha256").update(`${metadata.instanceId}:${slug}`).digest("hex").slice(0, 24)}`;
      return [`technician:email:${slug}@runory.invalid`, { resourceId, avatarUrl: `/demo/portraits/${slug}.png` }] as const;
    }).filter(([, portrait]) => requestedIds.has(portrait.resourceId)));
    if (!expected.size) return result;

    const rows = await queryAll<{ fixture_key: string; technician_id: string; resource_id: string }>(
      `SELECT binding.fixture_key, technician.id AS technician_id, technician.resource_id
       FROM runory_demo_showcase_records binding
       JOIN runory_demo_showcase showcase
         ON showcase.version = binding.version AND showcase.instance_id = binding.instance_id
           AND showcase.workspace_id = binding.workspace_id AND showcase.status = 'ready'
       JOIN ${businessTable("technician")} technician
         ON technician.id = binding.record_id AND technician.workspace_id = binding.workspace_id
           AND technician.user_id IS NULL
       JOIN ${TABLES.resources} resource
         ON resource.id = technician.resource_id AND resource.workspace_id = technician.workspace_id
           AND resource.resource_type = 'technician' AND resource.user_id IS NULL
       WHERE binding.version = ? AND binding.instance_id = ? AND binding.workspace_id = ?
         AND binding.object_key = 'technician'
         AND binding.fixture_key IN (${[...expected.keys()].map(() => "?").join(",")})`,
      [SHOWCASE_VERSION, metadata.instanceId, workspaceId, ...expected.keys()],
    );
    for (const row of rows) {
      const portrait = expected.get(row.fixture_key);
      if (portrait && row.resource_id === portrait.resourceId) {
        result.set(row.resource_id, { technicianId: row.technician_id, avatarUrl: portrait.avatarUrl });
      }
    }
  } catch {
    // Older/incomplete Demo fixtures retain initials. A cosmetic projection
    // must neither initialize missing data nor prevent normal record reads.
  }
  return result;
}

/** Apply only to records already admitted by the ordinary object read. */
export async function enrichDemoTechnicianPortraits<T extends Record<string, unknown>>(
  workspaceId: string,
  objectKey: string,
  records: T[],
): Promise<T[]> {
  if (objectKey !== "technician") return records;
  const candidates = records.filter(record => !record.user_id && !record.avatar_url && !record.user_id_avatar_url
    && typeof record.resource_id === "string" && !record.deleted_at);
  if (!candidates.length) return records;
  const portraits = await readDemoTechnicianPortraits(workspaceId, candidates.map(record => String(record.resource_id)));
  return records.map(record => {
    if (record.user_id || record.avatar_url || record.user_id_avatar_url || record.deleted_at) return record;
    const portrait = portraits.get(String(record.resource_id));
    return portrait && portrait.technicianId === record.id ? { ...record, avatar_url: portrait.avatarUrl } : record;
  });
}
