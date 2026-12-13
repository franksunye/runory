import { fork } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
// Standalone local check. Fork two separate runtimes against one disposable database.
// No provider, remote database, or external email delivery is used.
const base = fileURLToPath(new URL("../", import.meta.url));
const worker = process.argv[2] === "worker";
const directory = worker
  ? process.env.SYNTHETIC_DB_DIR
  : mkdtempSync(join(tmpdir(), "runory-synthetic-race-"));
assert(directory?.startsWith(join(tmpdir(), "runory-synthetic-race-")));
if (worker) assert(process.send && process.connected);
process.env.SYNTHETIC_DB_DIR = directory;
process.env.LIBSQL_URL = "file:" + join(directory, "race.db");
for (const k of [
  "RESEND_API_KEY",
  "RUNORY_EMAIL_FROM",
  "VAPID_PRIVATE_KEY",
  "VAPID_PUBLIC_KEY",
  "LIBSQL_AUTH_TOKEN",
  "TURSO_DATABASE_URL",
  "TURSO_AUTH_TOKEN",
])
  delete process.env[k];
process.env.RUNORY_SELF_HOST_EMAIL_OUTBOX_ENABLED = "0";
globalThis.fetch = async () => {
  throw new Error("Network forbidden");
};
const core = await import(join(base, "packages/platform-core/src/index.ts"));
const {
  ensureSchema,
  queryOne,
  queryAll,
  genId,
  createWorkspace,
  installPack,
  TABLES,
  businessTable,
  configureDispatch,
  updateRecord,
  createApiKey,
  createRecord,
  createAndScheduleVoiceWork,
  upsertVoiceCall,
  previewServiceIntake,
  getAvailableVoiceSlots,
} = core;
await ensureSchema();
if (worker) {
  const timeout = await queryOne("PRAGMA busy_timeout");
  process.on("message", async ({ startAt, ws, input, actor, key }) => {
    const until = startAt - Date.now();
    if (until > 3) await pause(until - 2);
    while (Date.now() < startAt) {}
    const started = Date.now();
    try {
      const data = await createAndScheduleVoiceWork(ws, input, actor, key);
      process.send({ pid: process.pid, started, ms: Date.now() - started, status: "OK", data });
    } catch (e) {
      process.send({
        pid: process.pid,
        started,
        ms: Date.now() - started,
        status: e.message,
        code: e.code,
        trace: e.message.includes("BUSY") ? e.stack?.slice(0, 720) : undefined,
      });
    }
  });
  process.send({ ready: true, pid: process.pid, timeout });
} else {
  const workers = [];
  let errors = 0,
    busy = 0,
    overlap = 0;
  try {
    const externalId = genId("owner");
    const ws = (
      await createWorkspace("Synthetic voice concurrency", undefined, {
        externalId,
        displayName: "Test Owner",
      })
    ).id;
    const userId = (await queryOne("SELECT id FROM " + TABLES.users + " WHERE external_id=?", [externalId]))
      .id;
    await installPack(ws, "fsm-pack");
    await installPack(ws, "voice-intake-poc-pack");
    const providerResourceId = genId("agent");
    const mapping = await createRecord(ws, "voice_provider_reference", {
      provider: "retell",
      resource_type: "agent",
      provider_resource_id: providerResourceId,
      status: "active",
    });
    const principal = "integration:" + mapping.id;
    const tech = await configureDispatch(ws, { type: "user", id: userId }, genId("configure"));
    await updateRecord(ws, "technician", tech.aggregate.id, { skills: "plumbing" });
    process.env.RUNORY_VOICE_DISPATCH_KEY = (
      await createApiKey(ws, userId, { name: "Dispatch", scopes: ["workspace:read", "records:write"] })
    ).token;
    process.env.RUNORY_VOICE_DISPATCH_POLICY = JSON.stringify({
      workspaceId: ws,
      providerResourceId,
      timeZone: "America/Chicago",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      opensAt: "09:00",
      closesAt: "17:00",
      services: { plumbing: { durationMinutes: 90, requiredSkill: "plumbing" } },
    });
    for (let i = 0; i < 2; i++) {
      const child = fork(fileURLToPath(import.meta.url), ["worker"]);
      workers.push(child);
      const [ready] = await once(child, "message", { signal: AbortSignal.timeout(25_000) });
      assert(ready.ready);
      console.log(ready);
    }
    async function begin(from) {
      const providerCallId = genId("call");
      const actor = { provider: "retell", providerCallId, integrationPrincipalId: principal };
      const input = {
        providerCallId,
        callerPhone: "+12125550123",
        contactName: "Fixture customer",
        customerEmail: "test@example.invalid",
        serviceCategory: "plumbing",
        issueDescription: genId("repair"),
        serviceAddress: "123 Test Street",
        urgency: "medium",
        confirmedFields: ["serviceAddress", "serviceCategory", "urgency"],
      };
      await upsertVoiceCall(ws, input);
      await previewServiceIntake(ws, input);
      const slots = await getAvailableVoiceSlots(ws, from, 2, input, actor);
      assert.equal(slots.length, 2);
      return {
        at: (index, key) => ({ ws, input: { ...input, selectedSlotId: slots[index].id }, actor, key }),
        slots,
      };
    }
    const bt = businessTable;
    const checks = {
      orders: bt("work_order"),
      visits: bt("service_visit"),
      assignments: TABLES.assignments,
      schedule: TABLES.scheduleEntries,
      execution: TABLES.visitExecutionItems,
      receipt: "voice_intake_idempotency",
      email: TABLES.outboxMessages + " WHERE message_type='message_delivery.email'",
      claimed: "voice_intake_slot_tokens WHERE consumed_at IS NOT NULL",
      confirmed: TABLES.scheduleEntries + " WHERE status='confirmed' AND conflict_state='none'",
      booked: bt("voice_call") + " WHERE outcome='visit_scheduled'",
      follow: bt("voice_follow_up"),
    };
    async function counts() {
      const out = {};
      for (const [name, table] of Object.entries(checks))
        out[name] = (await queryOne("SELECT COUNT(*) AS n FROM " + table)).n;
      return out;
    }
    const rounds = Number(process.env.ROUNDS ?? 4);
    assert(Number.isInteger(rounds) && rounds >= 1 && rounds <= 100);
    let day = 0;
    for (let n = 0; n < rounds; n++)
      for (const scenario of [
        "same-token-same-key",
        "same-token-new-key",
        "sibling-token",
        "competing-calls",
      ]) {
        const from = new Date(Date.UTC(2090, 0, ++day));
        const a = await begin(from),
          b = scenario === "competing-calls" ? await begin(from) : a;
        assert.equal(a.slots[0].startsAt, b.slots[0].startsAt);
        const key = genId("key"),
          same = scenario === "same-token-same-key";
        const params = [a.at(0, key), b.at(scenario === "sibling-token" ? 1 : 0, same ? key : genId("key"))];
        const before = await counts();
        const startAt = Date.now() + 35;
        const results = await Promise.all(
          workers.map(async (child, i) => {
            const report = once(child, "message", { signal: AbortSignal.timeout(12_000) });
            child.send({ ...params[i], startAt });
            return (await report)[0];
          }),
        );
        if (Math.max(...results.map((r) => r.started)) < Math.min(...results.map((r) => r.started + r.ms)))
          overlap++;
        const after = await counts();
        const deltas = Object.fromEntries(Object.keys(after).map((k) => [k, after[k] - before[k]]));
        const statuses = results.map((x) => x.status).sort();
        const diff = Math.abs(results[1].started - results[0].started);
        const time = results.map((r) => r.ms);
        try {
          assert.deepEqual(statuses, ["OK", same ? "OK" : "VOICE_SLOT_UNAVAILABLE"]);
          if (same) assert.deepEqual(results[0].data, results[1].data);
          for (const [name, count] of Object.entries(deltas))
            assert.equal(count, name === "follow" ? Number(scenario === "competing-calls") : 1, name);
          const receipt = results.find((r) => r.status === "OK").data;
          const joined = await queryAll(
            "SELECT s.id FROM " +
              TABLES.scheduleEntries +
              " s JOIN " +
              bt("service_visit") +
              " v ON v.schedule_entry_id=s.id AND s.subject_id=v.id JOIN " +
              TABLES.assignments +
              " a ON a.id=v.assignment_id AND a.subject_id=v.id AND a.resource_id=s.resource_id JOIN " +
              bt("voice_call") +
              " c ON c.service_visit_id=v.id AND c.work_order_id=v.work_order_id WHERE s.workspace_id=? AND s.id=? AND v.id=? AND a.id=? AND v.work_order_id=? AND s.start_at=? AND s.end_at=?",
            [
              ws,
              receipt.scheduleEntryId,
              receipt.serviceVisitId,
              receipt.assignmentId,
              receipt.workOrderId,
              receipt.startsAt,
              receipt.endsAt,
            ],
          );
          assert.equal(joined.length, 1);
          console.log("PASS", n, scenario, JSON.stringify({ statuses, time, diff }));
        } catch (e) {
          errors++;
          if (statuses.some((x) => /locked|busy/i.test(x))) busy++;
          console.log(
            "FAIL",
            n,
            scenario,
            JSON.stringify({
              statuses,
              time,
              diff,
              deltas,
              trace: errors === 1 ? results.map((x) => x.trace) : undefined,
            }),
            e.message.slice(0, 210),
          );
        }
      }
    console.log(
      "SUMMARY",
      JSON.stringify({ rounds, scenarios: day, overlap, errors, busy, totals: await counts() }),
    );
    if (errors > 0 || overlap === 0) process.exitCode = 1;
  } finally {
    for (const child of workers) child.kill();
    globalThis.__platformDb?.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
