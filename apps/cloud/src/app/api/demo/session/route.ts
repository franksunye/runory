import { NextRequest } from "next/server";
import {
  createDemoSession, getDemoSessionMetadata, isDemoDeploymentConfigured, DEMO_ROLE_ALIASES,
  DEMO_SESSION_TTL_SECONDS, DemoUnavailableError, SESSION_COOKIE_NAME, sessionCookieOptions, type DemoRole,
} from "@runory/platform-core";
import { requestApiKeyToken } from "@/lib/auth";
import { successResponse, handleError, invalidInput, forbidden, notFound, getOrCreateRequestId } from "@/lib/http";

export const dynamic = "force-dynamic";

// Vercel protects the whole isolated Demo deployment. Its temporary share
// grants permission to use these synthetic roles; it grants no customer role.
// Keep middleware's ordinary Origin/CSRF enforcement for this route.
export async function GET(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  if (!isDemoDeploymentConfigured()) return notFound("Demo is not available", requestId);
  try {
    if (requestApiKeyToken(request) !== null) return forbidden("Demo login does not accept an API key", requestId);
    return successResponse(await getDemoSessionMetadata(), 200, requestId, "no-store");
  } catch (error) {
    if (error instanceof DemoUnavailableError) return notFound("Demo is not available", requestId);
    return handleError(error, requestId);
  }
}

export async function POST(request: NextRequest) {
  const requestId = getOrCreateRequestId(request.headers.get("x-request-id"));
  if (!isDemoDeploymentConfigured()) return notFound("Demo is not available", requestId);
  try {
    if (requestApiKeyToken(request) !== null) return forbidden("Demo login does not accept an API key", requestId);
    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)
      || Object.keys(body).length !== 1 || !("role" in body)
      || !(DEMO_ROLE_ALIASES as readonly unknown[]).includes(body.role)) {
      return invalidInput("Choose a fixed Demo role", requestId);
    }
    const result = await createDemoSession(body.role as DemoRole, {
      ip: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown",
      userAgent: request.headers.get("user-agent") ?? "",
      previousToken: request.cookies.get(SESSION_COOKIE_NAME)?.value,
    });
    const { sessionToken, ...publicResult } = result;
    const response = successResponse(publicResult, 200, requestId, "no-store");
    response.cookies.set(SESSION_COOKIE_NAME, sessionToken, { ...sessionCookieOptions(), maxAge: DEMO_SESSION_TTL_SECONDS });
    response.cookies.set("dev-persona", "", { path: "/", httpOnly: true, sameSite: "lax", maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof DemoUnavailableError) return notFound("Demo is not available", requestId);
    return handleError(error, requestId);
  }
}
