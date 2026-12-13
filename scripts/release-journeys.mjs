// Use the same discovery for the complete local run and every CI partition.
// Time is dominated by a handful of real, multi-role browser journeys.
import assert from "node:assert/strict";

export const projects = ["desktop-chromium", "mobile-chromium"];
export const filters = ["g2-", "release-evidence.pw.ts", "mobile-device-draft-recovery.pw.ts", "mobile-field-record.pw.ts", "field-starter.pw.ts"];

// A file is assigned to exactly one group unless a long scenario opts into
// its own runner. Minimums protect existing coverage when a file is renamed
// or removed. Additional scenarios in a known file are included automatically.
const files = {
  "g2-mobile-reading.pw.ts": ["mobile", 10],
  "g2-mobile-ui.pw.ts": ["mobile", 4],
  "g2-pwa-field-safety.pw.ts": ["mobile", 11],
  "mobile-device-draft-recovery.pw.ts": ["mobile", 5],
  "mobile-field-record.pw.ts": ["mobile", 8],
  "release-evidence.pw.ts": ["mobile", 5],
  "g2-s0-crm-foundation.pw.ts": ["customer", 1],
  "g2-s4-customer-access.pw.ts": ["customer", 1],
  "g2-s1-quote-commercial-loop.pw.ts": ["sales", 1],
  "g2-s5-role-denial.pw.ts": ["sales", 3],
  "g2-s2-call-dispatch-continuity.pw.ts": ["calls", 1],
  "g2-s2-dispatch-field-completion.pw.ts": ["dispatch", 1],
  "g2-s3-invoice-sandbox-pay.pw.ts": ["billing", 1],
  "field-starter.pw.ts": ["assembly", 2],
};
// Start the longest combined groups first, leaving short groups last.
export const groups = ["mobile", "sales", "dispatch", "billing", "customer", "calls", "invoice-access", "assembly"];
// Run the slowest pairs on separate runners. The remaining groups amortize
// Playwright installation and server startup across both profiles.
export function browserJobs(selected) {
  const split = new Set(["customer", "invoice-access", "calls", "billing", "dispatch"]);
  return selected.flatMap(group => {
    assert(groups.includes(group), "Unknown browser group");
    return (split.has(group) ? projects : ["both"]).map(profile => ({ group, profile }));
  });
}


// Only narrow a PR when every path is understood. A change to the runtime,
// schema, authorization, shared UI, a fixture or CI itself needs all groups.
function affectedGroups(file) {
  if (file.startsWith("docs/") || file.startsWith("deploy/website/") ||
      ["README.md", "CONTRIBUTING.md", "SECURITY.md", "AGENTS.md"].includes(file)) return [];
  if (file.startsWith("apps/mcp/") || file.startsWith("apps/cli/") || file.startsWith("skills/")) return ["assembly"];
  const office = "apps/cloud/src/app/w/[workspaceId]/";
  if (file.startsWith(office + "calls/")) return ["assembly", "calls"];
  if (file.startsWith(office + "planning/")) return ["assembly", "calls", "mobile", "dispatch"];
  const field = "apps/cloud/src/app/m/w/[workspaceId]/";
  if (file === field + "work-orders/[workOrderId]/page.tsx") return ["assembly", "mobile", "calls", "invoice-access"];
  // Completion forms and receipts are shared by billing, dispatch, access
  // and customer journeys. Never match them via a broad mobile prefix.
  if (["schedule/page.tsx", "customers/page.tsx", "customers/[companyId]/page.tsx",
    "quotes/page.tsx", "quotes/[quoteId]/page.tsx", "visits/[visitId]/page.tsx",
    "work-orders/page.tsx", "account/page.tsx", "explore/page.tsx"].some(page => file === field + page)) {
    return ["assembly", "mobile"];
  }
  return groups;
}

export function planJourneys(event, paths) {
  if (event !== "pull_request" || !paths?.length) return { scope: "full", group: groups };
  const selected = new Set(paths.flatMap(affectedGroups));
  const group = groups.filter(name => selected.has(name));
  assert.equal(group.length, selected.size, "Unknown release group");
  return { scope: group.length === groups.length ? "full" : group.length ? "focused" : "static", group };
}

function cases(report, project) {
  assert.deepEqual(report.errors, [], "Playwright reported suite errors");
  const devices = project ? [project] : projects;
  const entries = [];
  function visit(suite, titles) {
    for (const spec of suite.specs) {
      // Playwright emits one spec with one test per selected profile. A
      // desktop pass cannot substitute for a missing, skipped or failed phone case.
      assert.deepEqual(spec.tests.map(test => test.projectName).sort(), [...devices].sort(),
        "Release test has missing, unexpected or duplicate browser projects");
      for (const test of spec.tests) {
        assert.equal(test.expectedStatus, "passed", "Release scenarios must be enabled");
      }
      const selector = [spec.file, ...titles, spec.title].join(" › ");
      entries.push({ spec, selector });
    }
    for (const child of suite.suites ?? []) visit(child, [...titles, child.title]);
  }
  for (const suite of report.suites) visit(suite, []);
  assert.equal(new Set(entries.map(({ spec }) => spec.id)).size, entries.length, "Duplicate test ID");
  return entries;
}

export function partition(discovery, project) {
  const plan = Object.fromEntries(groups.map(group => [group, []]));
  const counts = new Map();
  const roleGroups = new Set();
  for (const { spec, selector } of cases(discovery, project)) {
    assert(Object.hasOwn(files, spec.file), `Assign new release file ${spec.file} to a group`);
    counts.set(spec.file, (counts.get(spec.file) ?? 0) + 1);
    let group = files[spec.file][0];
    if (spec.file === "g2-s5-role-denial.pw.ts") {
      if (spec.tags.includes("invoice-access")) group = "invoice-access";
      if (spec.tags.includes("dispatch-access")) group = "calls";
      roleGroups.add(group);
    }
    plan[group].push({ id: spec.id, selector });
  }
  for (const [file, [, minimum]] of Object.entries(files)) {
    assert(counts.get(file) >= minimum, `Missing release coverage in ${file} (expected at least ${minimum})`);
  }
  for (const group of groups) assert(plan[group].length, `Empty release group: ${group}`);
  assert.deepEqual(roleGroups, new Set(["calls", "sales", "invoice-access"]), "Missing role denial coverage");
  return plan;
}

export function checkResults(expected, report, project) {
  const actual = cases(report, project);
  assert.deepEqual(actual.map(({ spec }) => spec.id).sort(), expected.map(item => item.id).sort(),
    "Executed release tests differ from the plan");
  for (const { spec, selector } of actual) {
    for (const test of spec.tests) {
      assert.equal(test.results.at(-1)?.status, "passed", `No passing result for ${test.projectName}: ${selector}`);
    }
  }
}
