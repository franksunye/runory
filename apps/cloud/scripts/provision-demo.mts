// Dedicated Demo only. This import graph is raw/side-effect free; do not import
// the core index, db helpers, migrations or fixture above the isolation gate.
import { provisionDemoDatabase, DemoProvisionError } from "../../../packages/platform-core/src/demo-provision";

try {
  const result = await provisionDemoDatabase(async identity => {
    const { seedDemoFixture } = await import("../../../packages/platform-core/src/demo-fixture");
    await seedDemoFixture(identity);
  });
  console.log(JSON.stringify({ operation: "provision-demo", status: result.status }));
} catch (error) {
  console.error(JSON.stringify({ operation: "provision-demo", status: "FAILED",
    code: error instanceof DemoProvisionError ? error.code : "FAILED" }));
  process.exitCode = 1;
} finally {
  // Nothing is imported/opened on the SKIPPED or rejected path.
  globalThis.__platformDb?.close();
}
