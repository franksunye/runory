import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { DEMO_AVATAR_URLS, DEMO_DISPLAY_NAMES, DEMO_PROJECT_ID, DEMO_ROLE_ALIASES, createDemoSession, getDemoSessionMetadata } from "./demo-session";
import { provisionDemoDatabase } from "./demo-provision";

const directory = mkdtempSync(join(tmpdir(), "runory-demo-fixture-"));
afterAll(() => {
  globalThis.__platformDb?.close();
  globalThis.__platformDb = undefined;
  globalThis.__platformSchemaReady = undefined;
  globalThis.__platformMigrationsRun = undefined;
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

it("creates a real replayable four-role Demo with dispatched work and submitted field evidence", async () => {
  for (const key of ["LIBSQL_AUTH_TOKEN", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN", "RETELL_API_KEY", "TWILIO_AUTH_TOKEN",
    "RETELL_WEBHOOK_SECRET", "RETELL_TOOL_SECRET", "VAPID_PRIVATE_KEY", "NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP",
    "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_CONNECT_WEBHOOK_SECRET", "RESEND_API_KEY",
    "PLATFORM_MAIL_PROVIDER_URL", "RUNORY_MAIL_PROVIDER_URL", "PLATFORM_ADMIN_EMAILS", "PLATFORM_DEV_BOOTSTRAP",
    "PLATFORM_OTP_RETURN_DEV_CODE", "PLATFORM_TRUST_IDENTITY_HEADERS", "RUNORY_TRUST_IDENTITY_HEADERS",
    "RUNORY_SELF_HOST_MAIL_MODE", "RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED"]) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries({ RUNORY_DEMO_ENABLED: "true", NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production",
    RUNORY_DEMO_PROJECT_ID: DEMO_PROJECT_ID, VERCEL_PROJECT_ID: DEMO_PROJECT_ID, RUNORY_DEMO_INSTANCE_ID: "integration_demo_fixture",
    LIBSQL_URL: `file:${join(directory, "demo.db")}` })) vi.stubEnv(key, value);
  const { seedDemoFixture } = await import("./demo-fixture");
  const { db, ensureSchema, execute, queryAll, queryOne, runWithDatabaseTransaction } = await import("./db");
  const { TABLES, businessTable } = await import("./contracts");
  const { assertDemoCompletionConfiguration, getDemoVisitDeliverable } = await import("./demo-form-configuration");
  // Fail during real Pack tracking after the explicitly declared Demo form
  // exists. A retry must preserve it rather than publish a second version or
  // allow a maintained default to add another required deliverable.
  let fixtureWorkspace = "";
  await expect(provisionDemoDatabase(async identity => {
    fixtureWorkspace = identity.workspaceId;
    await ensureSchema();
    await db.executeMultiple(`CREATE TRIGGER reject_demo_pack BEFORE INSERT ON ${TABLES.packInstallations}
      WHEN NEW.pack_id='fsm-pack' BEGIN SELECT RAISE(ABORT,'synthetic Pack interruption'); END;`);
    await seedDemoFixture(identity);
  })).rejects.toMatchObject({ code: "FAILED" });
  const definitionBeforeRetry = await queryAll(`SELECT * FROM ${TABLES.formDefinitions} WHERE workspace_id=? ORDER BY id`, [fixtureWorkspace]);
  const versionsBeforeRetry = await queryAll(`SELECT * FROM ${TABLES.formDefinitionVersions} WHERE workspace_id=? ORDER BY id`, [fixtureWorkspace]);
  const bindingBeforeRetry = await assertDemoCompletionConfiguration(fixtureWorkspace);
  expect(definitionBeforeRetry).toHaveLength(1);
  expect(versionsBeforeRetry).toHaveLength(1);
  expect(definitionBeforeRetry[0].form_key).toBe("demo-service-deliverable");
  const identitiesBeforeRetry = await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`);
  await db.executeMultiple("DROP TRIGGER reject_demo_pack;");
  // Model a build interruption after business commands committed but before
  // the marker became ready. Retrying must reuse every identity and command.
  await expect(provisionDemoDatabase(async identity => {
    await seedDemoFixture(identity);
    throw new Error("Synthetic interruption after fixture writes");
  })).rejects.toMatchObject({ code: "FAILED" });
  const requirementsBeforeRetry = await queryAll(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=? ORDER BY id`, [fixtureWorkspace]);
  expect(requirementsBeforeRetry).toHaveLength(2);
  expect(new Set(requirementsBeforeRetry.map(row => row.visit_id)).size).toBe(2);
  expect(requirementsBeforeRetry.every(row => row.form_definition_id === bindingBeforeRetry.form_definition_id
    && row.binding_id === bindingBeforeRetry.binding_id && row.form_version_id === versionsBeforeRetry[0].id)).toBe(true);
  await expect(provisionDemoDatabase(seedDemoFixture)).resolves.toEqual({ status: "READY" });
  const metadata = await getDemoSessionMetadata();
  expect(metadata.workspaceName).toBe("Acme Service Co.");
  expect(metadata.roles.map(role => role.role)).toEqual(["owner", "dispatcher", "technician", "viewer"]);
  const ws = metadata.workspaceId;
  expect(await assertDemoCompletionConfiguration(ws)).toEqual(bindingBeforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.formDefinitions} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(definitionBeforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.formDefinitionVersions} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(versionsBeforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(requirementsBeforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.users} ORDER BY id`)).toEqual(identitiesBeforeRetry);
  expect(await queryAll(`SELECT * FROM ${TABLES.packFormContributions} WHERE workspace_id=?`, [ws])).toHaveLength(0);
  for (const requirement of requirementsBeforeRetry) {
    expect(await getDemoVisitDeliverable(ws, String(requirement.visit_id))).toMatchObject({
      binding_id: bindingBeforeRetry.binding_id, form_definition_id: bindingBeforeRetry.form_definition_id,
      form_version_id: versionsBeforeRetry[0].id,
    });
  }
  const users = await queryAll<{ id: string; external_id: string; email: string; display_name: string; avatar_url: string; updated_at: string }>(
    `SELECT id,external_id,email,display_name,avatar_url,updated_at FROM ${TABLES.users} ORDER BY id`);
  expect(users).toHaveLength(4);
  expect(users.every(user => user.email.endsWith("@runory.invalid") && user.external_id.startsWith("demo:integration_demo_fixture:"))).toBe(true);
  for (const role of DEMO_ROLE_ALIASES) {
    expect(users.find(user => user.external_id.endsWith(`:${role}`))).toMatchObject({ display_name: DEMO_DISPLAY_NAMES[role], avatar_url: DEMO_AVATAR_URLS[role] });
    expect(metadata.roles.find(item => item.role === role)).toMatchObject({ displayName: DEMO_DISPLAY_NAMES[role], avatarUrl: DEMO_AVATAR_URLS[role] });
  }
  const handoffOrder = await queryOne<{ id: string; title: string }>(`SELECT id,title FROM ${businessTable("work_order")} WHERE workspace_id=? AND work_order_number='WO-DEMO-HANDOFF'`, [ws]);
  expect(handoffOrder?.title).toBe("Filter maintenance");
  const handoffPath = `/w/${metadata.workspaceSlug}/work-orders/${handoffOrder!.id}?tab=handoff`;
  expect(metadata.roles.find(role => role.role === "owner")?.redirectPath).toBe(handoffPath);
  expect(metadata.roles.find(role => role.role === "dispatcher")?.redirectPath).toBe(`/w/${metadata.workspaceSlug}/calls`);
  expect(metadata.roles.find(role => role.role === "technician")?.redirectPath).toBe(`/w/${metadata.workspaceSlug}/my-work`);
  expect(metadata.roles.find(role => role.role === "viewer")?.redirectPath).toBe(`/w/${metadata.workspaceSlug}/companies`);
  const { resolveSession } = await import("./auth");
  const ownerSession = await createDemoSession("owner", { ip: "127.0.0.1", userAgent: "fixture-validation" });
  expect(ownerSession.redirectPath).toBe(handoffPath);
  expect(await resolveSession(ownerSession.sessionToken)).toMatchObject({
    userId: users.find(user => user.external_id.endsWith(":owner"))!.id, authMethod: "session",
  });
  const memberships = await queryAll<{ role: string }>(`SELECT role FROM ${TABLES.organizationMemberships}`);
  expect(memberships.map(row => row.role).sort()).toEqual(["member", "member", "member", "owner"]);
  const technician = users.find(user => user.external_id.endsWith(":technician"))!;
  const assigned = await queryAll<{ user_id: string; status: string }>(`SELECT r.user_id,v.status FROM ${businessTable("service_visit")} v
    JOIN ${businessTable("technician")} t ON t.id=v.technician_id AND t.workspace_id=v.workspace_id
    JOIN ${TABLES.resources} r ON r.id=t.resource_id AND r.workspace_id=t.workspace_id WHERE v.workspace_id=?`, [ws]);
  expect(assigned).toHaveLength(2);
  expect(assigned.every(row => row.user_id === technician.id)).toBe(true);
  expect(assigned.map(row => row.status).sort()).toEqual(["completed", "scheduled"]);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.formSubmissions} WHERE workspace_id=? AND status='submitted'`, [ws]))?.count)).toBe(1);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.authIdentities}`))?.count)).toBe(0);
  expect(Number((await queryOne<{ count: number }>(`SELECT COUNT(*) AS count FROM ${TABLES.outboxMessages} WHERE message_type='message_delivery.email'`))?.count)).toBe(0);
  const before = await queryAll(`SELECT id,title,status FROM ${businessTable("work_order")} WHERE workspace_id=? ORDER BY id`, [ws]);
  expect(before).toHaveLength(3);
  expect(before.map(order => order.title).sort()).toEqual(["Filter maintenance", "HVAC: Rooftop cooling diagnostics", "Inspect rooftop cooling unit"]);
  const company = await queryOne<{ id: string; name: string }>(`SELECT id,name FROM ${businessTable("company")} WHERE workspace_id=?`, [ws]);
  expect(company?.name).toBe("Northline Property Services");
  expect(await queryOne<{ name: string; primary_company_id: string }>(`SELECT name,primary_company_id FROM ${businessTable("contact")} WHERE workspace_id=?`, [ws]))
    .toEqual({ name: "Maya Chen", primary_company_id: company!.id });
  const populate = vi.fn(seedDemoFixture);
  await expect(provisionDemoDatabase(populate)).resolves.toEqual({ status: "ALREADY_READY" });
  expect(populate).not.toHaveBeenCalled();
  expect(await queryAll(`SELECT id,title,status FROM ${businessTable("work_order")} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(before);
  expect(await queryAll(`SELECT id,external_id,email,display_name,avatar_url,updated_at FROM ${TABLES.users} ORDER BY id`)).toEqual(users);
  // A second snapshot without a Work Item must still be counted. Fault-inject
  // inside a rolled-back transaction so the original Visit remains immutable.
  await expect(runWithDatabaseTransaction(async () => {
    await execute(`INSERT INTO ${TABLES.visitExecutionRequirements}
      (id,workspace_id,visit_id,binding_id,form_definition_id,form_version_id,label,requirement_policy,created_at)
      SELECT 'synthetic-extra-requirement',workspace_id,visit_id,'synthetic-extra-binding',form_definition_id,form_version_id,label,requirement_policy,created_at
      FROM ${TABLES.visitExecutionRequirements} WHERE id=?`, [requirementsBeforeRetry[0].id]);
    await expect(getDemoVisitDeliverable(ws, String(requirementsBeforeRetry[0].visit_id))).rejects.toThrow(/Demo Visit requirements/);
    throw new Error("Rollback synthetic extra requirement");
  })).rejects.toThrow("Rollback synthetic extra requirement");
  expect(await queryAll(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(requirementsBeforeRetry);
  // An unexpected competing requirement is an explicit fixture error. The
  // resolver must not filter it away, deactivate it, or change old snapshots.
  const { createFormBinding, publishFormDefinition } = await import("./forms");
  const unexpected = await publishFormDefinition(ws, { formKey: "unexpected-completion", name: "Unexpected completion", schema: { blocks: [] } }, users[0].id);
  const unexpectedBinding = await createFormBinding(ws, unexpected.definitionId, {
    usageType: "service_deliverable", usageKey: "service_visit_completion", requirementPolicy: "required",
  });
  await expect(getDemoVisitDeliverable(ws, String(requirementsBeforeRetry[0].visit_id))).rejects.toThrow(/Demo completion configuration/);
  expect(await queryOne(`SELECT active FROM ${TABLES.formBindings} WHERE id=?`, [unexpectedBinding.bindingId])).toEqual({ active: 1 });
  expect(await queryAll(`SELECT * FROM ${TABLES.visitExecutionRequirements} WHERE workspace_id=? ORDER BY id`, [ws])).toEqual(requirementsBeforeRetry);
}, 120_000);
