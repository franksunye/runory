import { readFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import {
  getTablePrefix,
  getBusinessTablePrefix,
  getTableNamespacePrefixes,
  renderSqlWithPrefix,
} from "./platform-config";
import { validateIdentifier } from "./db";

// ── Resource Directory Resolution ──
// Local dev reads schema/ and catalog/ from the repository root.
// Vercel reads the prebuild snapshot from apps/cloud/.resources/.

function resourcesDir(name: string): string {
  const candidates = [
    resolve(process.cwd(), ".resources", name),
    resolve(process.cwd(), name),
    resolve(process.cwd(), "..", "..", name),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  throw new Error(
    `Resource directory "${name}" not found (tried: ${candidates.join(", ")})`
  );
}

// ── Table Prefix ──

const tablesManifest = JSON.parse(
  readFileSync(join(resourcesDir("schema"), "tables.json"), "utf-8")
) as {
  [key: string]: string;
};

export function tablePrefix(): string {
  return getTablePrefix();
}

export function tableName(shortName: keyof typeof tablesManifest): string {
  const suffix = tablesManifest[shortName];
  if (!suffix) throw new Error(`Unknown table: ${shortName}`);
  return `${tablePrefix()}${suffix}`;
}

// ── Resolved Table Names ──

const PREFIXES = getTableNamespacePrefixes();

export const TABLES = {
  // Generic, reusable SaaS Core.
  workspaces: `${PREFIXES.saas}workspaces`,
  organizations: `${PREFIXES.saas}organizations`,
  users: `${PREFIXES.saas}users`,
  organizationMemberships: `${PREFIXES.saas}organization_memberships`,
  workspaceTenants: `${PREFIXES.saas}workspace_tenants`,
  workspaceMemberships: `${PREFIXES.saas}workspace_memberships`,
  auditLogs: `${PREFIXES.saas}audit_logs`,
  authIdentities: `${PREFIXES.saas}auth_identities`,
  authChallenges: `${PREFIXES.saas}auth_challenges`,
  sessions: `${PREFIXES.saas}sessions`,
  rateLimitBuckets: `${PREFIXES.saas}rate_limit_buckets`,
  organizationInvitations: `${PREFIXES.saas}organization_invitations`,
  invitationWorkspaceGrants: `${PREFIXES.saas}invitation_workspace_grants`,
  apiKeys: `${PREFIXES.saas}api_keys`,
  organizationEntitlements: `${PREFIXES.saas}organization_entitlements`,
  usageEvents: `${PREFIXES.saas}usage_events`,
  usageRollups: `${PREFIXES.saas}usage_rollups`,
  billingCustomers: `${PREFIXES.saas}billing_customers`,
  subscriptions: `${PREFIXES.saas}subscriptions`,
  billingWebhookEvents: `${PREFIXES.saas}billing_webhook_events`,
  exportJobs: `${PREFIXES.saas}export_jobs`,
  deletionJobs: `${PREFIXES.saas}deletion_jobs`,

  // Runory Platform Runtime.
  installations: `${PREFIXES.runoryRuntime}installations`,
  workspaceCommandContracts: `${PREFIXES.runoryRuntime}workspace_command_contracts`,
  objectDefinitions: `${PREFIXES.runoryRuntime}object_definitions`,
  fieldDefinitions: `${PREFIXES.runoryRuntime}field_definitions`,
  viewDefinitions: `${PREFIXES.runoryRuntime}view_definitions`,
  viewPreferences: `${PREFIXES.runoryRuntime}view_preferences`,
  navigationItems: `${PREFIXES.runoryRuntime}navigation_items`,
  extensionDefinitions: `${PREFIXES.runoryRuntime}extension_definitions`,
  extensionVersions: `${PREFIXES.runoryRuntime}extension_versions`,
  extensionFieldValues: `${PREFIXES.runoryRuntime}extension_field_values`,
  agentRuns: `${PREFIXES.runoryRuntime}agent_runs`,
  workspaceDashboardLayout: `${PREFIXES.runoryRuntime}workspace_dashboard_layout`,
  packInstallations: `${PREFIXES.runoryRuntime}pack_installations`,
  starterApplications: `${PREFIXES.runoryRuntime}starter_applications`,
  packFormContributions: `${PREFIXES.runoryRuntime}pack_form_contributions`,
  packPermissionGroups: `${PREFIXES.runoryRuntime}pack_permission_groups`,
  packPermissionAssignments: `${PREFIXES.runoryRuntime}pack_permission_assignments`,
  businessRoleAssignments: `${PREFIXES.runoryRuntime}business_role_assignments`,
  relationDefinitions: `${PREFIXES.runoryRuntime}relation_definitions`,
  automationDefinitions: `${PREFIXES.runoryRuntime}automation_definitions`,
  automationRuns: `${PREFIXES.runoryRuntime}automation_runs`,

  // v0.5 Command Runtime.
  commandExecutions: `${PREFIXES.runoryRuntime}command_executions`,
  domainEvents: `${PREFIXES.runoryRuntime}domain_events`,
  outboxMessages: `${PREFIXES.runoryRuntime}outbox_messages`,

  // v0.8 Customer Access.
  customerAccessGrants: `${PREFIXES.runoryRuntime}customer_access_grants`,

  // v0.9.2 PWA Push Notifications.
  pushSubscriptions: `${PREFIXES.runoryRuntime}push_subscriptions`,
  pushPreferences: `${PREFIXES.runoryRuntime}push_preferences`,

  // Customer communication domain.
  conversations: `${PREFIXES.runoryRuntime}conversations`,
  conversationParticipants: `${PREFIXES.runoryRuntime}conversation_participants`,
  notifications: `${PREFIXES.runoryRuntime}notifications`,
  messages: `${PREFIXES.runoryRuntime}messages`,
  messageDeliveries: `${PREFIXES.runoryRuntime}message_deliveries`,

  // Workflow engine.
  workflowDefinitions: `${PREFIXES.runoryRuntime}workflow_definitions`,
  workflowDefinitionVersions: `${PREFIXES.runoryRuntime}workflow_definition_versions`,
  workflowInstances: `${PREFIXES.runoryRuntime}workflow_instances`,
  workflowEvents: `${PREFIXES.runoryRuntime}workflow_events`,
  workItems: `${PREFIXES.runoryRuntime}work_items`,
  approvalDecisions: `${PREFIXES.runoryRuntime}approval_decisions`,
  workflowTimers: `${PREFIXES.runoryRuntime}workflow_timers`,
  scheduledJobLeases: `${PREFIXES.runoryRuntime}scheduled_job_leases`,

  // Forms 2.0.
  formDefinitions: `${PREFIXES.runoryRuntime}form_definitions`,
  formDefinitionVersions: `${PREFIXES.runoryRuntime}form_definition_versions`,
  formBindings: `${PREFIXES.runoryRuntime}form_bindings`,
  formSubmissions: `${PREFIXES.runoryRuntime}form_submissions`,
  fieldReportDrafts: `${PREFIXES.runoryRuntime}field_report_drafts`,
  attachments: `${PREFIXES.runoryRuntime}attachments`,

  // v0.5 Assignment & Schedule.
  resources: `${PREFIXES.runoryRuntime}resources`,
  assignments: `${PREFIXES.runoryRuntime}assignments`,
  scheduleEntries: `${PREFIXES.runoryRuntime}schedule_entries`,

  // FSM execution projection. Created by the governed Plan & dispatch command.
  visitExecutionItems: `${PREFIXES.runoryRuntime}visit_execution_items`,
  visitExecutionRequirements: `${PREFIXES.runoryRuntime}visit_execution_requirements`,

  // Runory Catalog & Release Control Plane.
  catalogItems: `${PREFIXES.runoryCatalog}items`,
  catalogVersions: `${PREFIXES.runoryCatalog}versions`,
  catalogValidationRuns: `${PREFIXES.runoryCatalog}validation_runs`,
  catalogReleases: `${PREFIXES.runoryCatalog}releases`,
  packVersionLocks: `${PREFIXES.runoryCatalog}pack_version_locks`,
  releaseRollouts: `${PREFIXES.runoryCatalog}release_rollouts`,
  rolloutTargets: `${PREFIXES.runoryCatalog}rollout_targets`,
  compatibilityReports: `${PREFIXES.runoryCatalog}compatibility_reports`,
  // v0.9.4 — Upgrade policy and contract freeze
  platformPolicies: `${PREFIXES.runoryCatalog}platform_policies`,
  contractFreezeSnapshots: `${PREFIXES.runoryCatalog}contract_freeze_snapshots`,
  upgradeSnapshots: `${PREFIXES.runoryCatalog}upgrade_snapshots`,
  upgradeExecutionStates: `${PREFIXES.runoryCatalog}upgrade_execution_states`,
} as const;

// ── Business Table Prefix ──
// Business tables (created by module migrations) use a prefix to distinguish
// Runory business data from SaaS Core platform metadata.
// Default: "runory_business_" (e.g., "runory_business_customer", "runory_business_contact")
// Full ownership rules: docs/architecture/database-namespaces.md.
export const BUSINESS_TABLE_PREFIX = getBusinessTablePrefix();

export function businessTable(objectKey: string): string {
  return `${BUSINESS_TABLE_PREFIX}${validateIdentifier(objectKey)}`;
}

// ── Schema Rendering (retained for tooling/tests; migrations are the primary path) ──

const SCHEMA_SQL = readFileSync(
  join(resourcesDir("schema"), "runory_schema.sql"),
  "utf-8"
);

export function renderSchemaSql(prefix: string): string {
  return renderSqlWithPrefix(SCHEMA_SQL, prefix, BUSINESS_TABLE_PREFIX);
}

export function schemaStatements(prefix: string): string[] {
  return renderSchemaSql(prefix)
    .split(";")
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => line.trim() && !line.trim().startsWith("--"))
        .join("\n")
        .trim()
    )
    .filter((s) => s.length > 0)
    .map((s) => s + ";");
}

// ── Resource Paths (for installer.ts) ──

export const MODULES_DIR = resourcesDir("catalog/modules");
export const PACKS_DIR = resourcesDir("catalog/packs");
export const TEMPLATES_DIR = resourcesDir("catalog/templates");
export const PLATFORM_SERVICES_DIR = resourcesDir("catalog/platform-services");
