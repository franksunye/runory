import { createClient, type Client, type Transaction } from "@libsql/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { InvalidInputError, NotFoundError, RateLimitError } from "./context";
import { getDatabaseConnectionConfig } from "./database-connection-config";

type Environment = Record<string, string | undefined>;
export const DEMO_PROJECT_ID = "prj_BSoqndao2ymtx657IujGUnEtLCiA";
export const DEMO_MARKER_TABLE = "runory_demo_instance";
export const DEMO_MARKER_FORMAT = "runory.demo/v1";
export const DEMO_SESSION_TTL_SECONDS = 3600;
export const DEMO_ROLE_ALIASES = ["owner", "dispatcher", "technician", "viewer"] as const;
export type DemoRole = typeof DEMO_ROLE_ALIASES[number];
export const DEMO_AVATAR_URLS: Readonly<Record<DemoRole, string>> = {
  owner: "/demo/portraits/alex-morgan.png",
  dispatcher: "/demo/portraits/lisa-wang.png",
  technician: "/demo/portraits/david-park.png",
  viewer: "/demo/portraits/nora-wells.png",
};
export const DEMO_DISPLAY_NAMES: Readonly<Record<DemoRole, string>> = {
  owner: "Alex Morgan", dispatcher: "Lisa Wang", technician: "David Park", viewer: "Nora Wells",
};
const legacyDisplayNames: Record<DemoRole, string> = {
  owner: "Alex Morgan · Demo Owner", dispatcher: "Lisa Wang · Demo Dispatcher",
  technician: "David Park · Demo Technician", viewer: "Demo Viewer",
};

const labels: Record<DemoRole, string> = {
  owner: "Owner", dispatcher: "Dispatcher", technician: "Technician", viewer: "Viewer",
};
const forbiddenCredentials = [
  "RETELL_API_KEY", "RETELL_WEBHOOK_SECRET", "RETELL_TOOL_SECRET", "TWILIO_AUTH_TOKEN",
  "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "VAPID_PRIVATE_KEY",
  "STRIPE_CONNECT_WEBHOOK_SECRET", "RESEND_API_KEY", "PLATFORM_MAIL_PROVIDER_URL",
  "RUNORY_MAIL_PROVIDER_URL", "PLATFORM_ADMIN_EMAILS",
];
const forbiddenFlags = [
  "PLATFORM_DEV_BOOTSTRAP", "PLATFORM_OTP_RETURN_DEV_CODE", "PLATFORM_TRUST_IDENTITY_HEADERS",
  "RUNORY_TRUST_IDENTITY_HEADERS", "NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP",
];

/** Pure configuration check. This must not initialize the application database. */
export function isDemoDeploymentConfigured(env: Environment = process.env): boolean {
  return env.RUNORY_DEMO_ENABLED === "true"
    && env.NODE_ENV === "production" && env.VERCEL === "1"
    && (env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview")
    && env.RUNORY_DEMO_PROJECT_ID === DEMO_PROJECT_ID && env.VERCEL_PROJECT_ID === DEMO_PROJECT_ID
    && /^[a-zA-Z0-9_-]{8,80}$/.test(env.RUNORY_DEMO_INSTANCE_ID ?? "")
    && !forbiddenCredentials.some(key => Boolean(env[key]?.trim()))
    && !forbiddenFlags.some(key => env[key] === "true")
    && env.RUNORY_SELF_HOST_MAIL_MODE !== "operator"
    && env.RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED !== "1";
}

export class DemoUnavailableError extends NotFoundError {
  constructor() { super("Demo is not available"); }
}

interface DemoIdentity { userId: string; displayName: string; avatarUrl: string; storedAvatarUrl: string | null; hasAvatar: boolean }
interface DemoContext {
  instanceId: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  showcaseDate?: string;
  freshness?: DemoFreshness;
  identities: Record<DemoRole, DemoIdentity>;
  redirectPaths: Record<DemoRole, string>;
  prefix: string;
}

export interface DemoSessionMetadata {
  enabled: true;
  instanceId: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  showcaseDate?: string;
  freshness?: DemoFreshness;
  sessionTtlSeconds: number;
  roles: Array<{ role: DemoRole; label: string; displayName: string; avatarUrl: string; redirectPath: string }>;
}

export interface DemoFreshness {
  status: "current" | "refreshing" | "stale";
  businessDate: string;
  timeZone: "Asia/Shanghai";
  lastUpdatedAt: string | null;
}

function requireCheck(value: unknown): asserts value {
  if (!value) throw new DemoUnavailableError();
}

function openDemoClient(env: Environment): Client {
  requireCheck(isDemoDeploymentConfigured(env));
  try {
    const config = getDatabaseConnectionConfig(env);
    requireCheck(config);
    return createClient({ url: config.url, ...(config.authToken ? { authToken: config.authToken } : {}) });
  } catch { throw new DemoUnavailableError(); }
}

/** Real records determine the Owner's starting point; callers supply no IDs. */
async function demoDestinations(tx: Transaction, workspaceId: string, workspaceSlug: string, env: Environment): Promise<Record<DemoRole, string>> {
  const base = `/w/${encodeURIComponent(workspaceSlug)}`;
  const paths = { owner: `${base}/work-orders`, dispatcher: `${base}/calls`, technician: `${base}/my-work`, viewer: `${base}/companies` };
  const runtimePrefix = env.RUNORY_RUNTIME_TABLE_PREFIX ?? "runory_runtime_";
  const businessPrefix = env.BUSINESS_TABLE_PREFIX ?? env.RUNORY_BUSINESS_TABLE_PREFIX ?? "runory_business_";
  requireCheck([runtimePrefix, businessPrefix].every(prefix => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(prefix)));
  const drafts = `${runtimePrefix}field_report_drafts`;
  const orders = `${businessPrefix}work_order`;
  const tables = await tx.execute({ sql: "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?)", args: [drafts, orders] });
  if (tables.rows.length !== 2) return paths;
  const columns = await tx.execute(`PRAGMA table_info(${orders})`);
  const deletedFilter = columns.rows.some(column => column.name === "deleted_at") ? "AND w.deleted_at IS NULL" : "";
  const candidates = await tx.execute({
    sql: `SELECT w.id FROM ${drafts} d JOIN ${orders} w ON w.id=d.work_order_id AND w.workspace_id=d.workspace_id
      WHERE d.workspace_id=? ${deletedFilter}
      ORDER BY (d.report_id IS NOT NULL),d.prepared_at DESC,w.id ASC,d.submission_id ASC LIMIT 1`,
    args: [workspaceId],
  });
  const id = candidates.rows[0]?.id;
  if (typeof id === "string" && /^[a-zA-Z0-9_-]{3,100}$/.test(id)) paths.owner = `${base}/work-orders/${encodeURIComponent(id)}?tab=handoff`;
  return paths;
}

/** Optional receipt from the explicitly run synthetic-data enrichment. */
async function demoShowcaseDate(tx: Transaction, instanceId: string, workspaceId: string): Promise<string | undefined> {
  const tables = await tx.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='runory_demo_showcase'");
  if (tables.rows.length !== 1) return undefined;
  const rows = (await tx.execute({
    sql: `SELECT showcase_date FROM runory_demo_showcase
      WHERE instance_id=? AND workspace_id=? AND version='acme-service-v1' AND status='ready' LIMIT 2`,
    args: [instanceId, workspaceId],
  })).rows;
  const date = rows.length === 1 ? rows[0].showcase_date : undefined;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const parsed = Date.parse(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date ? date : undefined;
}

/** Read-only freshness projection. Runtime schema creation belongs to the
 * backed-up build; older v1 demonstrations keep their existing behavior. */
async function demoFreshness(tx: Transaction, instanceId: string, workspaceId: string, env: Environment): Promise<{ focusDate: string; freshness: DemoFreshness } | undefined> {
  if (env.RUNORY_DEMO_SHOWCASE_VERSION !== "acme-operations-v2") return undefined;
  const exists = (await tx.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='runory_demo_operating_window'")).rows;
  if (exists.length !== 1) return undefined;
  const rows = (await tx.execute({
    sql: `SELECT w.initial_date,w.last_completed_date,w.completed_at,w.lease,w.lease_expires_at,w.business_timezone
      FROM runory_demo_operating_window w JOIN runory_demo_showcase s
        ON s.version=w.version AND s.instance_id=w.instance_id AND s.workspace_id=w.workspace_id AND s.status='ready'
      WHERE w.version='acme-operations-v2' AND w.instance_id=? AND w.workspace_id=? LIMIT 2`,
    args: [instanceId, workspaceId],
  })).rows;
  const row = rows[0];
  if (rows.length !== 1 || row.business_timezone !== "Asia/Shanghai") return undefined;
  const focus = row.last_completed_date || row.initial_date;
  if (typeof focus !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(focus)
    || !Number.isFinite(Date.parse(`${focus}T00:00:00Z`))
    || new Date(`${focus}T00:00:00Z`).toISOString().slice(0, 10) !== focus) return undefined;
  const today = new Date(Date.now() + 8 * 60 * 60_000).toISOString().slice(0, 10);
  return { focusDate: focus, freshness: {
    status: row.last_completed_date === today ? "current" : row.lease && Number(row.lease_expires_at) > Date.now() ? "refreshing" : "stale",
    businessDate: today, timeZone: "Asia/Shanghai",
    lastUpdatedAt: typeof row.completed_at === "string" ? row.completed_at : null,
  } };
}

/**
 * Read an explicitly provisioned marker before touching application helpers.
 * Importing db/query/ensureSchema here would turn a rejected probe into a
 * migration attempt on whichever database the deployment accidentally uses.
 */
async function inspectDemo(tx: Transaction, env: Environment): Promise<DemoContext> {
  const markers = await tx.execute(`SELECT id, format, instance_id, vercel_project_id, workspace_id,
    role_users_json, status FROM ${DEMO_MARKER_TABLE} LIMIT 2`);
  requireCheck(markers.rows.length === 1);
  const marker = markers.rows[0];
  requireCheck(Number(marker.id) === 1 && marker.format === DEMO_MARKER_FORMAT && marker.status === "ready"
    && marker.instance_id === env.RUNORY_DEMO_INSTANCE_ID && marker.vercel_project_id === DEMO_PROJECT_ID);
  requireCheck(typeof marker.workspace_id === "string" && /^[a-zA-Z0-9_-]{3,100}$/.test(marker.workspace_id));
  requireCheck(typeof marker.role_users_json === "string" && marker.role_users_json.length < 4096);
  const roleUsers: unknown = JSON.parse(marker.role_users_json);
  requireCheck(roleUsers && typeof roleUsers === "object" && !Array.isArray(roleUsers));
  const users = roleUsers as Record<string, unknown>;
  requireCheck(Object.keys(users).length === DEMO_ROLE_ALIASES.length
    && DEMO_ROLE_ALIASES.every(role => typeof users[role] === "string" && /^[a-zA-Z0-9_-]{3,100}$/.test(users[role] as string))
    && new Set(Object.values(users)).size === DEMO_ROLE_ALIASES.length);
  const prefix = env.SAAS_TABLE_PREFIX ?? "saas_";
  requireCheck(/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(prefix));
  const workspace = (await tx.execute({
    sql: `SELECT w.id, w.slug, w.name, wt.organization_id FROM ${prefix}workspaces w
      JOIN ${prefix}workspace_tenants wt ON wt.workspace_id=w.id
      JOIN ${prefix}organizations o ON o.id=wt.organization_id
      WHERE w.id=? AND w.status='active' AND o.status='active'`,
    args: [marker.workspace_id],
  })).rows;
  requireCheck(workspace.length === 1 && typeof workspace[0].slug === "string"
    && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(workspace[0].slug)
    && typeof workspace[0].name === "string");
  const identities = {} as Record<DemoRole, DemoIdentity>;
  for (const role of DEMO_ROLE_ALIASES) {
    const userId = users[role] as string;
    const rows = (await tx.execute({
      sql: `SELECT u.id, u.external_id, u.email, u.display_name, u.avatar_url, wm.role AS workspace_role, om.role AS organization_role
        FROM ${prefix}users u
        JOIN ${prefix}workspace_memberships wm ON wm.user_id=u.id AND wm.workspace_id=? AND wm.status='active'
        JOIN ${prefix}organization_memberships om ON om.user_id=u.id AND om.organization_id=? AND om.status='active'
        WHERE u.id=? AND u.status='active'
        AND (SELECT COUNT(*) FROM ${prefix}workspace_memberships x WHERE x.user_id=u.id AND x.status='active')=1
        AND (SELECT COUNT(*) FROM ${prefix}organization_memberships x WHERE x.user_id=u.id AND x.status='active')=1`,
      args: [marker.workspace_id, workspace[0].organization_id, userId],
    })).rows;
    const user = rows[0];
    requireCheck(rows.length === 1 && user.external_id === `demo:${marker.instance_id}:${role}`
      && typeof user.email === "string" && /^[a-zA-Z0-9._+-]+@runory\.invalid$/.test(user.email)
      && typeof user.display_name === "string" && user.display_name.length > 0
      && user.organization_role === (role === "owner" ? "owner" : "member")
      && user.workspace_role === (role === "owner" ? "admin" : role === "viewer" ? "viewer" : "member"));
    const hasAvatar = typeof user.avatar_url === "string" && user.avatar_url.trim().length > 0;
    identities[role] = {
      userId, displayName: user.display_name, hasAvatar,
      storedAvatarUrl: typeof user.avatar_url === "string" ? user.avatar_url : null,
      avatarUrl: hasAvatar ? String(user.avatar_url) : DEMO_AVATAR_URLS[role],
    };
  }
  const showcaseDate = await demoShowcaseDate(tx, String(marker.instance_id), marker.workspace_id);
  const operating = await demoFreshness(tx, String(marker.instance_id), marker.workspace_id, env);
  return {
    instanceId: String(marker.instance_id), workspaceId: marker.workspace_id,
    workspaceSlug: workspace[0].slug, workspaceName: workspace[0].name, identities, prefix,
    ...(operating ? { showcaseDate: operating.focusDate, freshness: operating.freshness } : showcaseDate ? { showcaseDate } : {}),
    redirectPaths: await demoDestinations(tx, marker.workspace_id, workspace[0].slug, env),
  };
}

async function readContext(client: Client, env: Environment): Promise<DemoContext> {
  const tx = await client.transaction("read");
  try {
    const context = await inspectDemo(tx, env);
    await tx.commit();
    return context;
  } catch {
    await tx.rollback().catch(() => undefined);
    throw new DemoUnavailableError();
  } finally { tx.close(); }
}

export async function getDemoSessionMetadata(env: Environment = process.env): Promise<DemoSessionMetadata> {
  const client = openDemoClient(env);
  try {
    const context = await readContext(client, env);
    return {
      enabled: true, instanceId: context.instanceId, workspaceId: context.workspaceId,
      workspaceSlug: context.workspaceSlug, workspaceName: context.workspaceName,
      ...(context.showcaseDate ? { showcaseDate: context.showcaseDate } : {}),
      ...(context.freshness ? { freshness: context.freshness } : {}),
      sessionTtlSeconds: DEMO_SESSION_TTL_SECONDS,
      roles: DEMO_ROLE_ALIASES.map(role => ({ role, label: labels[role],
        displayName: context.identities[role].displayName, avatarUrl: context.identities[role].avatarUrl,
        redirectPath: context.redirectPaths[role] })),
    };
  } catch { throw new DemoUnavailableError(); }
  finally { client.close(); }
}

/** Used only after normal session authentication, never to mint an identity. */
export async function isDemoWorkspaceIdentity(userId: string, workspaceId: string, env: Environment = process.env): Promise<boolean> {
  const client = openDemoClient(env);
  try {
    const context = await readContext(client, env);
    return context.workspaceId === workspaceId && Object.values(context.identities).some(identity => identity.userId === userId);
  } finally { client.close(); }
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * Older fixed Demo identities predate their portrait assets. Initialize only
 * missing images and exact legacy fixture names for the four identities
 * validated in this same write transaction. Never overwrite custom profiles.
 * This never runs from GET, provisioning or a schema migration.
 * Persisting the ordinary user field lets People, Planning and actor displays
 * share the existing identity pipeline instead of matching a person's name.
 */
async function initializeDemoProfiles(tx: Transaction, context: DemoContext, timestamp: string): Promise<void> {
  for (const role of DEMO_ROLE_ALIASES) {
    const identity = context.identities[role];
    const assignments: string[] = [];
    const values: string[] = [];
    const changes: { avatarUrl?: string; displayName?: string } = {};
    if (!identity.hasAvatar) {
      assignments.push("avatar_url=?");
      values.push(DEMO_AVATAR_URLS[role]);
      changes.avatarUrl = DEMO_AVATAR_URLS[role];
    }
    if (identity.displayName === legacyDisplayNames[role]) {
      assignments.push("display_name=?");
      values.push(DEMO_DISPLAY_NAMES[role]);
      changes.displayName = DEMO_DISPLAY_NAMES[role];
    }
    if (!assignments.length) continue;
    const updated = await tx.execute({
      sql: `UPDATE ${context.prefix}users SET ${assignments.join(",")},updated_at=?
        WHERE id=? AND external_id=? AND status='active' AND display_name=? AND avatar_url IS ?`,
      args: [...values, timestamp, identity.userId, `demo:${context.instanceId}:${role}`, identity.displayName, identity.storedAvatarUrl],
    });
    if (updated.rowsAffected !== 1) throw new DemoUnavailableError();
    await tx.execute({
      sql: `INSERT INTO ${context.prefix}audit_logs(id,workspace_id,actor_type,actor_id,action,entity_type,entity_id,after_json,created_at)
        VALUES(?,?,'system',?,'demo.profile.initialize','user',?,?,?)`,
      args: [`aud_${randomUUID()}`, context.workspaceId, `demo:${context.instanceId}`, identity.userId,
        JSON.stringify({ instanceId: context.instanceId, role, ...changes, synthetic: true }), timestamp],
    });
    if (changes.displayName) identity.displayName = changes.displayName;
  }
}

export async function createDemoSession(
  role: DemoRole,
  request: { ip: string; userAgent: string; previousToken?: string },
  env: Environment = process.env,
) {
  requireCheck(isDemoDeploymentConfigured(env));
  if (!(DEMO_ROLE_ALIASES as readonly string[]).includes(role)) throw new InvalidInputError("Unknown Demo role");
  const client = openDemoClient(env);
  try {
    // The first database transaction is strictly read-only, even for POST.
    await readContext(client, env);
    const tx = await client.transaction("write");
    try {
      // Recheck in the write transaction so a reset/reprovision cannot race
      // a valid marker read and issue a session for a stale identity.
      const context = await inspectDemo(tx, env);
      const identity = context.identities[role];
      const now = new Date();
      const ts = now.toISOString();
      const windowStart = new Date(Math.floor(now.getTime() / 900_000) * 900_000).toISOString();
      const ipHash = hash(`demo:${context.instanceId}:${request.ip.slice(0,128)}`);
      const buckets = (await tx.execute({
        sql: `SELECT count FROM ${context.prefix}rate_limit_buckets WHERE bucket_type='demo_session_ip' AND bucket_key=? AND window_start=?`,
        args: [ipHash, windowStart],
      })).rows;
      if (Number(buckets[0]?.count ?? 0) >= 30) throw new RateLimitError("Too many Demo sessions. Try again later.");
      await tx.execute({
        sql: `INSERT INTO ${context.prefix}rate_limit_buckets(id,bucket_type,bucket_key,count,window_start,window_end)
          VALUES(?,'demo_session_ip',?,1,?,?)
          ON CONFLICT(bucket_type,bucket_key,window_start) DO UPDATE SET count=count+1`,
        args: [`rl_${randomUUID()}`, ipHash, windowStart, new Date(Date.parse(windowStart)+900_000).toISOString()],
      });
      await initializeDemoProfiles(tx, context, ts);
      if (request.previousToken && /^[a-f0-9]{64}$/.test(request.previousToken)) {
        await tx.execute({
          sql: `UPDATE ${context.prefix}sessions SET status='revoked',revoked_at=? WHERE token_hash=? AND status='active'
            AND user_id IN (?,?,?,?)`,
          args: [ts, hash(request.previousToken), ...DEMO_ROLE_ALIASES.map(alias => context.identities[alias].userId)],
        });
      }
      const sessionToken = randomBytes(32).toString("hex");
      const expiresAt = new Date(now.getTime()+DEMO_SESSION_TTL_SECONDS*1000).toISOString();
      const sessionId = `sess_${randomUUID()}`;
      await tx.execute({
        sql: `INSERT INTO ${context.prefix}sessions(id,user_id,token_hash,status,ip_hash,user_agent_hash,created_at,last_used_at,expires_at)
          VALUES(?,?,?,'active',?,?,?,?,?)`,
        args: [sessionId, identity.userId, hash(sessionToken), ipHash, hash(request.userAgent), ts, ts, expiresAt],
      });
      await tx.execute({
        sql: `INSERT INTO ${context.prefix}audit_logs(id,workspace_id,actor_type,actor_id,action,entity_type,entity_id,after_json,created_at)
          VALUES(?,?,'system',?,'demo.session.create','session',?,?,?)`,
        args: [`aud_${randomUUID()}`, context.workspaceId, `demo:${context.instanceId}`, sessionId,
          JSON.stringify({ instanceId: context.instanceId, role, userId: identity.userId, expiresAt, synthetic: true }), ts],
      });
      await tx.commit();
      return {
        role, workspaceId: context.workspaceId, workspaceSlug: context.workspaceSlug,
        redirectPath: context.redirectPaths[role], expiresAt,
        principal: { userId: identity.userId, displayName: identity.displayName }, sessionToken,
      };
    } catch (error) {
      await tx.rollback().catch(() => undefined);
      if (error instanceof RateLimitError || error instanceof InvalidInputError) throw error;
      throw new DemoUnavailableError();
    } finally { tx.close(); }
  } catch (error) {
    if (error instanceof RateLimitError || error instanceof InvalidInputError || error instanceof DemoUnavailableError) throw error;
    // Connection/transaction failures can contain provider details. Keep the
    // public route (and its error logger) from receiving those raw errors.
    throw new DemoUnavailableError();
  } finally { client.close(); }
}
