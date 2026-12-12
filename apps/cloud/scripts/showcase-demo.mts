// Only the explicitly opted-in, validated Demo may import business runtime.
// In the build chain this runs after the mandatory database backup succeeds.
import { DemoShowcaseError, provisionDemoShowcase } from "../../../packages/platform-core/src/demo-showcase-provision";

try {
  const result = await provisionDemoShowcase(async identity => {
    const { seedDemoShowcase } = await import("../../../packages/platform-core/src/demo-showcase-fixture");
    return seedDemoShowcase(identity);
  });
  console.log(JSON.stringify({ operation: "demo-showcase", status: result.status, ...(result.counts ? { counts: result.counts } : {}) }));
} catch (error) {
  console.error(JSON.stringify({ operation: "demo-showcase", status: "FAILED", code: error instanceof DemoShowcaseError ? error.code : "FAILED" }));
  process.exitCode = 1;
} finally {
  globalThis.__platformDb?.close();
}
