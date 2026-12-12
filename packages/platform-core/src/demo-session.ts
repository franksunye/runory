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

const labels: Record<DemoRole, string> = {
  owner: "Demo Owner", dispatcher: "Demo Dispatcher", technician: "Demo Technician", viewer: "Demo Viewer",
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

interface DemoIdentity { userId: string; displayName: string }
interface DemoContext {
  instanceId: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  identities: Record<DemoRole, DemoIdentity>;
  prefix: string;
}

export interface DemoSessionMetadata {
  enabled: true;
  instanceId: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  sessionTtlSeconds: number;
  roles: Array<{ role: DemoRole; label: string; displayName: string }>;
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
      sql: `SELECT u.id, u.external_id, u.email, u.display_name, wm.role AS workspace_role, om.role AS organization_role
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
    identities[role] = { userId, displayName: user.display_name };
  }
  return {
    instanceId: String(marker.instance_id), workspaceId: marker.workspace_id,
    workspaceSlug: workspace[0].slug, workspaceName: workspace[0].name, identities, prefix,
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
      sessionTtlSeconds: DEMO_SESSION_TTL_SECONDS,
      roles: DEMO_ROLE_ALIASES.map(role => ({ role, label: labels[role], displayName: context.identities[role].displayName })),
    };
  } catch { throw new DemoUnavailableError(); }
  finally { client.close(); }
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");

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
        redirectPath: `/w/${encodeURIComponent(context.workspaceSlug)}`, expiresAt,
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
