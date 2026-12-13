import test from "node:test";
import assert from "node:assert/strict";
import { browserJobs, checkResults, groups, partition, planJourneys, projects } from "./release-journeys.mjs";

// Independent baseline for the 52 release cases at 6c03e36 and 2 assembly cases. A discovery
// change should be reviewed together with its coverage impact.
const baseline = {
  "field-starter": 2, "g2-mobile-reading": 10, "g2-mobile-ui": 4, "g2-pwa-field-safety": 11,
  "mobile-device-draft-recovery": 5, "mobile-field-record": 8, "release-evidence": 5,
  "g2-s0-crm-foundation": 1, "g2-s1-quote-commercial-loop": 1,
  "g2-s2-call-dispatch-continuity": 1, "g2-s2-dispatch-field-completion": 1,
  "g2-s3-invoice-sandbox-pay": 1, "g2-s4-customer-access": 1, "g2-s5-role-denial": 3,
};

function report(projectName) {
  return { errors: [], suites: Object.entries(baseline).map(([name, size]) => ({
    title: name, specs: [], suites: [{ title: "scenario", specs: Array.from({ length: size }, (_, i) => ({
      title: String(i), file: name + ".pw.ts", id: name + i,
      tags: name === "g2-s5-role-denial" ? [[], ["dispatch-access"], ["invoice-access"]][i] : [],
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
    assert.equal(Object.values(plan).flat().length, 54);
    assert.equal(plan["invoice-access"].length, 1);
    checkResults(Object.values(plan).flat(), discovery, project);
    const specs = discovery.suites[0].suites[0].specs;
    specs.push({ ...specs[0], id: "new", title: "another test" });
    assert.equal(Object.values(partition(discovery, project)).flat().length, 55);
  }
});

test("grouped runs require the exact case list and both projects for every ID", () => {
  const discovery = report(projects[0]);
  const specs = discovery.suites.flatMap(suite => suite.suites[0].specs);
  for (const spec of specs) {
    spec.tests.push({ ...spec.tests[0], projectName: projects[1] });
  }
  const plan = partition(discovery);
  assert.deepEqual(Object.keys(plan), groups);
  const expected = Object.values(plan).flat();
  assert.equal(expected.length, specs.length);
  const verify = () => checkResults(expected, discovery);
  verify();
  const tests = specs[0].tests;
  const mobile = tests.pop();
  assert.throws(() => partition(discovery), /projects/);
  assert.throws(verify, /projects/);
  tests.push(tests[0]);
  assert.throws(verify, /projects/);
  tests[1] = mobile;
  assert.throws(() => partition(discovery, projects[0]), /projects/);
  mobile.results = [{ status: "skipped" }];
  assert.throws(verify, /No passing result for mobile-chromium/);
  mobile.results = [{ status: "failed" }, { status: "passed" }];
  verify();
  tests[0].results = [];
  assert.throws(verify, /No passing result for desktop-chromium/);
});

test("an unassigned file, missing test, empty group or wrong device fails discovery", () => {
  const project = projects[0];
  const discovery = report(project);
  const specs = discovery.suites.at(-1).suites[0].specs;
  assert.throws(() => partition(discovery, projects[1]), /project|chromium/);
  specs[1].tags = [];
  assert.throws(() => partition(discovery, project), /role denial/);
  specs[1].tags = ["dispatch-access"];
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

test("only explicit PR paths narrow coverage, never a release candidate", () => {
  const select = (...paths) => planJourneys("pull_request", paths);
  const full = { scope: "full", group: groups };
  const docs = ["docs/README.md", "deploy/website/homepage.py"];
  assert.deepEqual(select(...docs), { scope: "static", group: [] });
  for (const event of ["push", "workflow_dispatch", undefined]) {
    assert.deepEqual(planJourneys(event, docs), full);
  }
  assert.deepEqual(select(), full);
  const field = "apps/cloud/src/app/m/w/[workspaceId]/";
  for (const file of ["new.ts", "schema/change.sql", "apps/cloud/src/app/layout.tsx",
    "apps/cloud/src/app/api/auth/route.ts", "catalog/packs/new.json", ".github/workflows/release-gate.yml",
    field + "work/[workItemId]/form/page.tsx", field + "visits/[visitId]/records/[submissionId]/page.tsx"]) {
    assert.deepEqual(select(...docs, "apps/mcp/src/index.ts", file), full);
  }
});

test("focused PRs retain assembly and the union of affected real browser behaviors", () => {
  const select = (...paths) => planJourneys("pull_request", paths);
  const field = "apps/cloud/src/app/m/w/[workspaceId]/";
  const office = "apps/cloud/src/app/w/[workspaceId]/";
  assert.deepEqual(select("apps/mcp/src/index.ts", "skills/test/SKILL.md"), { scope: "focused", group: ["assembly"] });
  assert.deepEqual(select("README.md", field + "schedule/page.tsx", office + "calls/page.tsx").group.sort(),
    ["assembly", "calls", "mobile"]);
  assert.deepEqual(select(field + "work-orders/[workOrderId]/page.tsx").group.sort(),
    ["assembly", "calls", "invoice-access", "mobile"]);
  assert.deepEqual(select(office + "planning/page.tsx").group.sort(), ["assembly", "calls", "dispatch", "mobile"]);
});

test("mixed runner plan covers every requested browser exactly once", () => {
  for (const selected of [groups, ["mobile", "customer"], ["calls"], ["assembly"], []]) {
    const jobs = browserJobs(selected);
    const pairs = jobs.flatMap(({ group, profile }) =>
      (profile === "both" ? projects : [profile]).map(project => [group, project]));
    assert.deepEqual(pairs, selected.flatMap(group => projects.map(project => [group, project])));
    assert.equal(new Set(jobs.map(job => job.group + "/" + job.profile)).size, jobs.length);
  }
  assert.equal(browserJobs(groups).length, 11);
  assert.throws(() => browserJobs(["unknown"]));
});
