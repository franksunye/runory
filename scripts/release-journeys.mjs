// Use the same discovery for the complete local run and every CI partition.
// Time is dominated by a handful of real, multi-role browser journeys.
import assert from "node:assert/strict";

export const projects = ["desktop-chromium", "mobile-chromium"];
export const filters = ["g2-", "release-evidence.pw.ts", "mobile-device-draft-recovery.pw.ts", "mobile-field-record.pw.ts"];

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
  "g2-s2-call-dispatch-continuity.pw.ts": ["dispatch", 1],
  "g2-s2-dispatch-field-completion.pw.ts": ["dispatch", 1],
  "g2-s3-invoice-sandbox-pay.pw.ts": ["billing", 1],
};
export const groups = [...new Set(Object.values(files).map(([group]) => group)), "invoice-access"];

function cases(report, project) {
  assert.deepEqual(report.errors, [], "Playwright reported suite errors");
  const entries = [];
  function visit(suite, titles) {
    for (const spec of suite.specs) {
      assert.equal(spec.tests.length, 1, "Run exactly one project per group");
      const [test] = spec.tests;
      assert.equal(test.projectName, project);
      assert.equal(test.expectedStatus, "passed", "Release scenarios must be enabled");
      const selector = [spec.file, ...titles, spec.title].join(" › ");
      entries.push({ spec, test, selector });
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
  for (const { spec, selector } of cases(discovery, project)) {
    assert(Object.hasOwn(files, spec.file), `Assign new release file ${spec.file} to a group`);
    counts.set(spec.file, (counts.get(spec.file) ?? 0) + 1);
    const group = spec.tags.includes("invoice-access") ? "invoice-access" : files[spec.file][0];
    plan[group].push({ id: spec.id, selector });
  }
  for (const [file, [, minimum]] of Object.entries(files)) {
    assert(counts.get(file) >= minimum, `Missing release coverage in ${file} (expected at least ${minimum})`);
  }
  for (const group of groups) assert(plan[group].length, `Empty release group: ${group}`);
  return plan;
}

export function checkResults(expected, report, project) {
  const actual = cases(report, project);
  assert.deepEqual(actual.map(({ spec }) => spec.id).sort(), expected.map(item => item.id).sort(),
    "Executed release tests differ from the plan");
  for (const { test, selector } of actual) {
    assert.equal(test.results.at(-1)?.status, "passed", `No passing result for ${selector}`);
  }
}
