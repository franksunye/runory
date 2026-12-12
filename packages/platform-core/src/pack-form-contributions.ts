import { lt as versionLessThan } from "semver";
import type { PackFormContribution, PackManifest } from "@runory/contracts";
import { TABLES } from "./contracts";
import { execute, now, queryAll, queryOne, runWithDatabaseTransaction } from "./db";
import { createFormBinding, publishFormDefinition } from "./forms";
import { computeManifestChecksum } from "./manifest-checksum";

export interface PackFormConfigurationOutcome {
  contributionKey: string;
  formKey: string;
  status: "installed" | "updated" | "unchanged" | "preserved";
  reason?: "unmanaged_form_key" | "workspace_customized" | "alternate_required_binding" | "source_version_conflict";
  definitionId?: string;
  versionId?: string;
  bindingIds: string[];
}

interface Receipt {
  pack_version: string;
  contribution_checksum: string;
  form_key: string;
  form_definition_id: string;
  form_definition_version_id: string;
  definition_checksum: string;
  bindings_json: string;
}

interface Definition {
  id: string;
  form_key: string;
  name: string;
  status: string;
  active_version_id: string | null;
  schema_json: string | null;
  layout_json: string | null;
}

interface Binding {
  id: string;
  form_definition_id: string;
  usage_type: string;
  usage_key: string | null;
  label_override: string | null;
  timing_json: string | null;
  requirement_policy: string;
  target_mapping_json: string | null;
  active: number;
}

interface BindingReceipt { id: string; checksum: string }

function definitionChecksum(definition: Definition): string {
  return computeManifestChecksum({
    formKey: definition.form_key,
    name: definition.name,
    status: definition.status,
    schema: definition.schema_json ? JSON.parse(definition.schema_json) : null,
    layout: definition.layout_json ? JSON.parse(definition.layout_json) : null,
  });
}

function bindingChecksum(binding: Binding): string {
  return computeManifestChecksum({
    definitionId: binding.form_definition_id,
    usageType: binding.usage_type,
    usageKey: binding.usage_key,
    labelOverride: binding.label_override,
    timing: binding.timing_json ? JSON.parse(binding.timing_json) : null,
    requirementPolicy: binding.requirement_policy,
    targetMapping: binding.target_mapping_json ? JSON.parse(binding.target_mapping_json) : null,
    active: binding.active,
  });
}

async function readDefinition(workspaceId: string, formKey: string): Promise<Definition | undefined> {
  return queryOne<Definition>(
    `SELECT d.id, d.form_key, d.name, d.status, d.active_version_id, v.schema_json, v.layout_json
     FROM ${TABLES.formDefinitions} d
     LEFT JOIN ${TABLES.formDefinitionVersions} v
       ON v.id = d.active_version_id AND v.form_definition_id = d.id AND v.workspace_id = d.workspace_id
     WHERE d.workspace_id = ? AND d.form_key = ?`,
    [workspaceId, formKey],
  );
}

async function readBindings(workspaceId: string, definitionId: string): Promise<Binding[]> {
  return queryAll<Binding>(
    `SELECT * FROM ${TABLES.formBindings} WHERE workspace_id = ? AND form_definition_id = ?`,
    [workspaceId, definitionId],
  );
}

/**
 * Apply source-backed default Forms through the shared Forms services. A receipt
 * grants update ownership only while its exact version/content/bindings remain
 * intact. This is configuration provenance, never a dispatch-readiness cache.
 *
 * The bounded write transaction covers publication, usage bindings and receipt
 * together. It deliberately excludes Pack/module DDL and demo records.
 */
export async function installPackFormContributions(
  workspaceId: string,
  pack: PackManifest,
): Promise<PackFormConfigurationOutcome[]> {
  if (!pack.formContributions?.length) return [];
  return runWithDatabaseTransaction(async () => {
    const outcomes: PackFormConfigurationOutcome[] = [];
    for (const contribution of pack.formContributions!) {
      outcomes.push(await applyContribution(workspaceId, pack, contribution));
    }
    return outcomes;
  });
}

async function applyContribution(
  workspaceId: string,
  pack: PackManifest,
  contribution: PackFormContribution,
): Promise<PackFormConfigurationOutcome> {
  const receipt = await queryOne<Receipt>(
    `SELECT * FROM ${TABLES.packFormContributions}
     WHERE workspace_id = ? AND pack_id = ? AND contribution_key = ?`,
    [workspaceId, pack.id, contribution.key],
  );
  const definition = await readDefinition(workspaceId, contribution.formKey);
  const bindings = definition ? await readBindings(workspaceId, definition.id) : [];
  const base = {
    contributionKey: contribution.key,
    formKey: contribution.formKey,
    definitionId: definition?.id,
    versionId: definition?.active_version_id ?? undefined,
    bindingIds: bindings.filter((b) => b.active === 1).map((b) => b.id),
  };
  const preserve = (reason: PackFormConfigurationOutcome["reason"]): PackFormConfigurationOutcome => ({
    ...base, status: "preserved", reason,
  });
  const contributionChecksum = computeManifestChecksum(contribution);
  const previousBindings = receipt ? JSON.parse(receipt.bindings_json) as BindingReceipt[] : [];

  if (!receipt && definition) return preserve("unmanaged_form_key");
  if (receipt) {
    if (!definition || definition.id !== receipt.form_definition_id
      || definition.active_version_id !== receipt.form_definition_version_id
      || definitionChecksum(definition) !== receipt.definition_checksum
      || previousBindings.some((saved) => {
        const current = bindings.find((binding) => binding.id === saved.id);
        return !current || bindingChecksum(current) !== saved.checksum
          || bindings.filter((binding) => binding.active === 1
            && binding.usage_type === current.usage_type && binding.usage_key === current.usage_key).length !== 1;
      })) return preserve("workspace_customized");

    // A changed payload must have a new, forward Pack version. Never silently
    // rewrite a release or roll an installed definition back to older content.
    if (versionLessThan(pack.version, receipt.pack_version)
      || (pack.version === receipt.pack_version && receipt.contribution_checksum !== contributionChecksum)) {
      return preserve("source_version_conflict");
    }
    if (receipt.contribution_checksum === contributionChecksum) {
      if (pack.version !== receipt.pack_version) {
        await execute(`UPDATE ${TABLES.packFormContributions}
          SET pack_version = ?, manifest_checksum = ?, updated_at = ?
          WHERE workspace_id = ? AND pack_id = ? AND contribution_key = ?`,
        [pack.version, computeManifestChecksum(pack), now(), workspaceId, pack.id, contribution.key]);
      }
      return { ...base, status: "unchanged", bindingIds: previousBindings.map((b) => b.id) };
    }
  }

  for (const binding of contribution.bindings) {
    // A future source binding must not overwrite a workspace-owned binding
    // added to the maintained definition after installation.
    if (bindings.some((current) => current.usage_type === binding.usageType && current.usage_key === (binding.usageKey ?? null)
      && !previousBindings.some((saved) => saved.id === current.id))) return preserve("workspace_customized");
    if (binding.requirementPolicy !== "required") continue;
    const alternate = await queryOne<{ id: string }>(
      `SELECT b.id FROM ${TABLES.formBindings} b
       JOIN ${TABLES.formDefinitions} d ON d.workspace_id = b.workspace_id AND d.id = b.form_definition_id
       WHERE b.workspace_id = ? AND b.usage_type = ?
         AND ((b.usage_key IS NULL AND ? IS NULL) OR b.usage_key = ?)
         AND b.requirement_policy = 'required' AND b.active = 1
         AND d.status = 'active' AND d.active_version_id IS NOT NULL
         AND (? IS NULL OR b.form_definition_id != ?) LIMIT 1`,
      [workspaceId, binding.usageType, binding.usageKey ?? null, binding.usageKey ?? null,
        definition?.id ?? null, definition?.id ?? null],
    );
    if (alternate) return preserve("alternate_required_binding");
  }

  let definitionId = definition?.id;
  let versionId = definition?.active_version_id;
  const desiredChecksum = computeManifestChecksum({
    formKey: contribution.formKey, name: contribution.name, status: "active",
    schema: contribution.schema, layout: contribution.layout ?? null,
  });
  if (!definition || definitionChecksum(definition) !== desiredChecksum) {
    const published = await publishFormDefinition(workspaceId, contribution, `pack:${pack.id}@${pack.version}`);
    definitionId = published.definitionId;
    versionId = published.versionId;
    if (definition && definition.name !== contribution.name) {
      await execute(`UPDATE ${TABLES.formDefinitions} SET name = ? WHERE workspace_id = ? AND id = ?`,
        [contribution.name, workspaceId, definitionId]);
    }
  }

  const bindingIds: string[] = [];
  for (const binding of contribution.bindings) {
    const result = await createFormBinding(workspaceId, definitionId!, binding);
    bindingIds.push(result.bindingId);
  }
  for (const saved of previousBindings) {
    if (!bindingIds.includes(saved.id)) {
      await execute(`UPDATE ${TABLES.formBindings} SET active = 0, updated_at = ? WHERE workspace_id = ? AND id = ?`,
        [now(), workspaceId, saved.id]);
    }
  }
  const appliedBindings = await readBindings(workspaceId, definitionId!);
  const bindingReceipts = bindingIds.map((id) => ({
    id, checksum: bindingChecksum(appliedBindings.find((binding) => binding.id === id)!),
  }));
  const timestamp = now();
  await execute(
    `INSERT INTO ${TABLES.packFormContributions}
       (workspace_id, pack_id, contribution_key, pack_version, manifest_checksum, contribution_checksum,
        form_key, form_definition_id, form_definition_version_id, definition_checksum, bindings_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, pack_id, contribution_key) DO UPDATE SET
       pack_version = excluded.pack_version, manifest_checksum = excluded.manifest_checksum,
       contribution_checksum = excluded.contribution_checksum, form_key = excluded.form_key,
       form_definition_id = excluded.form_definition_id, form_definition_version_id = excluded.form_definition_version_id,
       definition_checksum = excluded.definition_checksum, bindings_json = excluded.bindings_json, updated_at = excluded.updated_at`,
    [workspaceId, pack.id, contribution.key, pack.version, computeManifestChecksum(pack), contributionChecksum,
      contribution.formKey, definitionId!, versionId!, desiredChecksum, JSON.stringify(bindingReceipts), timestamp, timestamp],
  );
  return { ...base, status: receipt ? "updated" : "installed", definitionId: definitionId!, versionId: versionId!, bindingIds };
}
