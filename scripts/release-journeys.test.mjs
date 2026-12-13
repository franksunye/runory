import test from "node:test";
import assert from "node:assert/strict";
import { checkResults, groups, partition, projects } from "./release-journeys.mjs";

// Independent baseline for the 52 release cases at 6c03e36. A discovery
// change should be reviewed together with its coverage impact.
const baseline = {
  "g2-mobile-reading": 10, "g2-mobile-ui": 4, "g2-pwa-field-safety": 11,
  "mobile-device-draft-recovery": 5, "mobile-field-record": 8, "release-evidence": 5,
  "g2-s0-crm-foundation": 1, "g2-s1-quote-commercial-loop": 1,
  "g2-s2-call-dispatch-continuity": 1, "g2-s2-dispatch-field-completion": 1,
  "g2-s3-invoice-sandbox-pay": 1, "g2-s4-customer-access": 1, "g2-s5-role-denial": 3,
};

function report(projectName) {
  return { errors: [], suites: Object.entries(baseline).map(([name, size]) => ({
    title: name, specs: [], suites: [{ title: "scenario", specs: Array.from({ length: size }, (_, i) => ({
      title: String(i), file: name + ".pw.ts", id: name + i,
      tags: name === "g2-s5-role-denial" && i === 2 ? ["invoice-access"] : [],
      tests: [{ projectName, expectedStatus: "passed", results: [{ status: "passed" }] }],
    })) }],
  })) };
}

test("both projects run every scenario once, including new tests in existing files", () => {
  assert.deepEqual(projects, ["desktop-chromium", "mobile-chromium"]);
  assert.equal(new Set(groups).size, groups.length);
  for (const project of projects) {
    const discovery = report(project);
    const plan = partition(discovery, project);
    assert.equal(Object.values(plan).flat().length, 52);
    assert.equal(plan["invoice-access"].length, 1);
    checkResults(Object.values(plan).flat(), discovery, project);
    const specs = discovery.suites[0].suites[0].specs;
    specs.push({ ...specs[0], id: "new", title: "another test" });
    assert.equal(Object.values(partition(discovery, project)).flat().length, 53);
  }
});

test("an unassigned file, missing test, empty group or wrong device fails discovery", () => {
  const project = projects[0];
  const discovery = report(project);
  const specs = discovery.suites.at(-1).suites[0].specs;
  assert.throws(() => partition(discovery, projects[1]), /project|chromium/);
  specs[2].tags = [];
  assert.throws(() => partition(discovery, project), /Empty/);
  specs.pop();
  assert.throws(() => partition(discovery, project), /Missing/);
  specs[0].file = "new.pw.ts";
  assert.throws(() => partition(discovery, project), /Assign/);
});

test("retries need a real pass and cannot replace another test", () => {
  const project = projects[0];
  const actual = report(project);
  const expected = Object.values(partition(actual, project)).flat();
  const verify = () => checkResults(expected, actual, project);
  const specs = actual.suites[0].suites[0].specs;
  const t = specs[0].tests[0];
  t.results = [];
  assert.throws(verify, /No passing/);
  for (const status of ["skipped", "failed", "timedOut", "interrupted"]) {
    t.results = [{ status }];
    assert.throws(verify, /No passing/);
  }
  t.results = [{ status: "failed" }, { status: "passed" }];
  verify();
  t.expectedStatus = "failed";
  assert.throws(verify, /enabled/);
  t.expectedStatus = "passed";
  specs[0].id = specs[1].id;
  assert.throws(verify, /Duplicate/);
  specs.shift();
  assert.throws(verify, /differ/);
});
