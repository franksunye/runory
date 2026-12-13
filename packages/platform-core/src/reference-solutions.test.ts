import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { referenceSolutionSchema, type ProvisioningResult, type ReferenceSolution } from "@runory/contracts";
import { satisfies } from "semver";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseModuleRef } from "./catalog-release";
import { inspectWorkspaceCommandContractRepair } from "./command-contract-repair";
import { businessTable, PACKS_DIR } from "./contracts";
import { queryOne } from "./db";
import { loadModuleManifest, loadPackManifest } from "./installer";
import { getInstallations, getInstalledPacks, getObjects } from "./metadata";
import { applyReferenceSolution } from "./provisioning";

const directory = join(PACKS_DIR, "..", "reference-solutions");
const solutions = readdirSync(directory).filter(file => file.endsWith(".solution.json")).sort()
  .map(file => referenceSolutionSchema.parse(JSON.parse(readFileSync(join(directory, file), "utf8"))));
const actor = { externalId: "solution-test", displayName: "Solution Test" };

it("ships the reactive-service composition", () => {
  const solution = solutions.find(item => item.name === "reactive-service");
  expect(solution?.spec.packs.map(pack => pack.packId)).toEqual(
    expect.arrayContaining(["crm-lite-pack", "fsm-pack", "sales-quote-pack"]),
  );
});

async function checkComposition(solution: ReferenceSolution, result: ProvisioningResult, retry = false) {
  expect(result.steps.filter(step => step.status === "failed")).toEqual([]);
  expect(result.status).toBe("success");
  expect(result.packsInstalled).toEqual(solution.spec.packs.map(pack => pack.packId));
  const packs = await getInstalledPacks(result.workspaceId);
  const installations = await getInstallations(result.workspaceId);
  const owners = new Map<string, string>();
  const installedOrder: string[] = [];
  expect(packs).toHaveLength(solution.spec.packs.length);
  for (const { packId, includeDemoData } of solution.spec.packs) {
    const pack = loadPackManifest(packId);
    expect(packs).toContainEqual(expect.objectContaining({
      packId: pack.id, packVersion: pack.version, demoDataStatus: includeDemoData ? "loaded" : "none",
    }));
    const details = result.steps.find(step => step.step === `install_pack:${packId}`)?.details;
    expect(details?.formConfiguration).toEqual((pack.formContributions ?? []).map(form => expect.objectContaining({
      contributionKey: form.key, formKey: form.formKey, status: retry ? "unchanged" : "installed",
    })));
    const installed = details?.modulesInstalled;
    if (!Array.isArray(installed)) throw new Error(`Missing installation details for ${packId}`);
    installedOrder.push(...installed);
    for (const ref of pack.modules) {
      const { moduleId, range } = parseModuleRef(ref);
      const manifest = loadModuleManifest(moduleId);
      // Shared modules retain their first installer and must satisfy every consuming Pack.
      if (!owners.has(moduleId)) owners.set(moduleId, packId);
      expect(satisfies(manifest.version, range), `${packId} requires ${ref}`).toBe(true);
      expect(installations).toContainEqual(expect.objectContaining({
        moduleId, moduleVersion: manifest.version, packId: owners.get(moduleId), status: "installed",
      }));
    }
  }
  expect(installations).toHaveLength(owners.size);
  expect([...installedOrder].sort()).toEqual(retry ? [] : [...owners.keys()].sort());
  const available = new Set<string>();
  for (const id of installedOrder) {
    for (const dependency of loadModuleManifest(id).dependencies ?? []) {
      expect(available, `${id} requires ${dependency} first`).toContain(dependency);
    }
    available.add(id);
  }
  const contracts = await inspectWorkspaceCommandContractRepair(result.workspaceId);
  const modules = [...owners.keys()].map(loadModuleManifest);
  expect(contracts.sources.filter(source => source.sourceKind === "module").map(source => source.sourceId).sort())
    .toEqual(modules.filter(module => module.domain?.commands?.length).map(module => module.id).sort());
  expect(contracts.sources.filter(source => source.status !== "in_sync")).toEqual([]);
  expect(contracts.orphanedSources).toEqual([]);
  const objects = await getObjects(result.workspaceId);
  expect(objects.map(object => `${object.moduleId}/${object.objectKey}`).sort())
    .toEqual(modules.flatMap(module => module.objects.map(object => `${module.id}/${object.key}`)).sort());
  return objects;
}

describe.each(solutions)("$name@$version", solution => {
  beforeEach(() => {
    const database = mkdtempSync(join(tmpdir(), "runory-reference-"));
    vi.stubEnv("LIBSQL_URL", `file:${join(database, "solution.db")}`);
    vi.stubEnv("LIBSQL_AUTH_TOKEN", undefined);
    return () => {
      globalThis.__platformDb?.close();
      globalThis.__platformDb = undefined;
      globalThis.__platformSchemaReady = undefined;
      globalThis.__platformMigrationsRun = undefined;
      vi.unstubAllEnvs();
      rmSync(database, { recursive: true, force: true });
    };
  });

  it("applies the published manifest including its demo data choices", async () => {
    const result = await applyReferenceSolution(solution, actor);
    await checkComposition(solution, result);
    if (solution.spec.packs.some(pack => pack.includeDemoData)) expect(result.demoRecordsCreated).toBeGreaterThan(0);
  });

  it("composes and reapplies without demo records or duplicate installations", async () => {
    const packs = solution.spec.packs.map(pack => ({ ...pack, includeDemoData: false }));
    const clean = { ...solution, spec: { ...solution.spec, packs } };
    const first = await applyReferenceSolution(clean, actor);
    const objects = await checkComposition(clean, first);
    expect(first.demoRecordsCreated).toBe(0);
    const again = await applyReferenceSolution(clean, actor, { existingWorkspaceId: first.workspaceId });
    expect(again.workspaceId).toBe(first.workspaceId);
    expect(await checkComposition(clean, again, true)).toEqual(objects);
    expect(again.demoRecordsCreated).toBe(0);
    for (const { objectKey } of objects) {
      expect(await queryOne(`SELECT 1 FROM ${businessTable(objectKey)} WHERE workspace_id = ? LIMIT 1`,
        [again.workspaceId]), objectKey).toBeUndefined();
    }
  });
});
