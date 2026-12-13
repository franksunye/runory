// Edge-safe. Keep the tag and its CSP exceptions out of development, previews,
// verification builds, the protected Demo and customer-run installations.
export const CLOUD_HOST = "runory.vercel.app";
export function cloudMeasurementEnabled(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env.NODE_ENV === "production" && env.VERCEL_ENV === "production" && env.VERCEL === "1"
    && env.RUNORY_DEMO_ENABLED !== "true" && env.RUNORY_SELF_HOST_CANDIDATE !== "1"
    && env.PLATFORM_DEPLOYMENT_MODE !== "local" && env.RUNORY_ISOLATED_VERIFICATION !== "true"
    && env.PLATFORM_DEV_BOOTSTRAP !== "true" && env.PLATFORM_TRUST_IDENTITY_HEADERS !== "true"
    && env.RUNORY_TRUST_IDENTITY_HEADERS !== "true";
}

export const MILESTONE_HEADER = "X-Runory-Milestone";
