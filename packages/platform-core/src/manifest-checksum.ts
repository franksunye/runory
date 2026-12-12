import { createHash } from "node:crypto";

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [
      key, sortKeysDeep((value as Record<string, unknown>)[key]),
    ]));
  }
  return value;
}

/** Canonical content hash shared by Catalog artifacts and installation receipts. */
export function computeManifestChecksum(manifest: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(sortKeysDeep(manifest))).digest("hex");
}
