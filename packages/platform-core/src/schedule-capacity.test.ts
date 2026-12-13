import { createClient } from "@libsql/client";
import { beforeAll, expect, it, vi } from "vitest";
import { reassignAssignment } from "./assignment";
import { businessTable, TABLES } from "./contracts";
import { execute, genId, now, queryAll, queryOne, runWithDatabaseTransaction } from "./db";
import { createVisit, triageWorkOrder } from "./fsm-commands";
import { installPack } from "./installer";
import { createRecord, createWorkspace } from "./metadata";
import * as pushTransaction from "./push-transaction";
import { confirmSchedule, detectConflicts, getScheduleEntries, rescheduleSchedule } from "./schedule";

let ws: string;
let actor: { type: "user"; id: string };
let tech: { id: string; resource_id: string };
let backup: typeof tech;

beforeAll(async () => {
  ws = (await createWorkspace("Calendar capacity")).id;
  await installPack(ws, "fsm-pack", { includeDemoData: true });
  const user = await queryOne<{ id: string }>(
    `SELECT id FROM ${TABLES.users} WHERE external_id = 'persona:dispatcher'`);
  actor = { type: "user", id: user!.id };
  const technicians = await queryAll<typeof tech>(
    `SELECT t.id, t.resource_id FROM ${businessTable("technician")} t
     JOIN ${TABLES.users} u ON u.id = t.user_id
     WHERE t.workspace_id = ? AND u.external_id IN ('persona:technician', 'persona:technician-james')
     ORDER BY u.external_id`, [ws]);
  expect(technicians).toHaveLength(2);
  [tech, backup] = technicians;
});

async function prepare(technicianId: string, scheduledStart: string, scheduledEnd: string) {
  const order = await createRecord(ws, "work_order", { title: "Synthetic repair", status: "new", source: "manual" });
  await triageWorkOrder(ws, order.id, actor, 1);
  const command = genId("dispatch");
  const dispatch = () => createVisit(ws, order.id, actor, 2, { technicianId, scheduledStart, scheduledEnd }, command);
  const visit = () => queryOne<{ id: string; assignment_id: string; schedule_entry_id: string }>(
    `SELECT id, assignment_id, schedule_entry_id FROM ${businessTable("service_visit")}
     WHERE workspace_id = ? AND work_order_id = ?`, [ws, order.id]);
  return { order, command, dispatch, visit };
}

it("compares instants across offset and fractional formats and allows both touching edges", async () => {
  const first = await prepare(tech.id, "2090-01-01T05:00:00-05:00", "2090-01-01T06:00:00-05:00");
  await first.dispatch();
  const check = (from: string, to: string) => detectConflicts(ws, tech.resource_id, from, to);
  expect(await check("2090-01-01T09:00:00Z", "2090-01-01T10:00:00.000Z")).toHaveLength(0);
  expect(await check("2090-01-01T11:00:00.000Z", "2090-01-01T12:00:00Z")).toHaveLength(0);
  expect(await check("2090-01-01T10:59:59.999Z", "2090-01-01T11:00:00.001Z")).toHaveLength(1);
  expect(await check("2090-01-01T11:30:00+0100", "2090-01-01T11:45:00+0100")).toHaveLength(1);
  await expect(check("2090-01-01T10:00:00Z", "2090-01-01T11:00:00+02:00"))
    .rejects.toMatchObject({ code: "INVALID_INPUT" });
  const next = await prepare(tech.id, "2090-01-01T11:00:00.000Z", "2090-01-01T12:00:00.000Z");
  await next.dispatch();
  expect(await check("2090-01-01T11:00:00Z", "2090-01-01T12:00:00Z")).toHaveLength(1);
});

it("does not treat an unreadable confirmed interval as free capacity for that resource", async () => {
  const id = genId("sched");
  const resource = genId("res");
  await execute(`INSERT INTO ${TABLES.scheduleEntries}
    (id,workspace_id,subject_type,subject_id,resource_id,start_at,end_at,status,created_at,updated_at)
    VALUES (?,?,'service_visit',?,?,'bad-start','bad-stop','confirmed',?,?)`,
    [id, ws, genId("visit"), resource, now(), now()]);
  const check = () => detectConflicts(ws, resource, "2090-01-01T09:00:00Z", "2090-01-01T10:00:00Z");
  expect(await check()).toMatchObject([{ id }]);
  await execute(`UPDATE ${TABLES.scheduleEntries} SET status = 'cancelled' WHERE id = ?`, [id]);
  expect(await check()).toHaveLength(0);
});

it("rolls back a stale dispatch if another SQLite connection reserves the slot after preflight", async () => {
  const start = "2090-01-02T10:00:00.000Z";
  const end = "2090-01-02T11:00:00.000Z";
  const manual = await prepare(tech.id, start, end);
  const assignments = () => queryAll(`SELECT id FROM ${TABLES.assignments} WHERE workspace_id = ? ORDER BY id`, [ws]);
  const before = await assignments();
  const url = process.env.LIBSQL_URL!;
  expect(url).toMatch(/^file:/);
  const independent = createClient({ url });
  const commit = pushTransaction.commitWithPush;
  // Pause at the real write boundary so the competing commit wins deterministically.
  const spy = vi.spyOn(pushTransaction, "commitWithPush").mockImplementationOnce(async (statements, context) => {
    await independent.execute({
      sql: `INSERT INTO ${TABLES.scheduleEntries}
            (id,workspace_id,subject_type,subject_id,resource_id,start_at,end_at,status,created_at,updated_at)
            VALUES (?,?,'service_visit',?,?,?,?,'confirmed',?,?)`,
      args: [genId("sched"), ws, genId("visit"), tech.resource_id,
        "2090-01-02T05:00:00-05:00", "2090-01-02T06:00:00-05:00", now(), now()],
    });
    return commit(statements, context);
  });
  try {
    await expect(manual.dispatch()).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
  } finally {
    spy.mockRestore();
    independent.close();
  }
  expect(await manual.visit()).toBeUndefined();
  expect(await assignments()).toEqual(before);
  expect(await queryOne(`SELECT status, aggregate_version FROM ${businessTable("work_order")} WHERE id = ?`,
    [manual.order.id])).toEqual({ status: "triaged", aggregate_version: 2 });
  expect(await queryOne(`SELECT id FROM ${TABLES.commandExecutions} WHERE workspace_id = ? AND command_id = ?`,
    [ws, manual.command])).toBeUndefined();
  // An explicit retry now sees the overlap and follows the existing manual review path.
  await manual.dispatch();
  expect(await getScheduleEntries(ws, { subjectId: (await manual.visit())!.id }))
    .toMatchObject([{ status: "tentative", conflictState: "conflict" }]);
  await expect(confirmSchedule(ws, (await manual.visit())!.schedule_entry_id, actor.id))
    .rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
  expect(await detectConflicts(ws, tech.resource_id, start, end)).toHaveLength(1);
});

it("serializes reassignment and rescheduling into the same free window", async () => {
  const move = await prepare(tech.id, "2090-01-03T08:00:00Z", "2090-01-03T09:00:00Z");
  const swap = await prepare(backup.id, "2090-01-03T05:00:00-05:00", "2090-01-03T06:00:00-05:00");
  await move.dispatch();
  await swap.dispatch();
  const moving = (await move.visit())!;
  const swapping = (await swap.visit())!;
  const from = "2090-01-03T10:00:00.000Z";
  const to = "2090-01-03T11:00:00.000Z";
  await Promise.all([
    rescheduleSchedule(ws, moving.schedule_entry_id, from, to, actor.id),
    reassignAssignment(ws, swapping.assignment_id, tech.resource_id, actor.id),
  ]);
  const entries = await getScheduleEntries(ws, { resourceId: tech.resource_id, from, to, overlap: true });
  expect(entries.map(row => row.subjectId).sort()).toEqual([moving.id, swapping.id].sort());
  expect(entries.map(row => [row.status, row.conflictState]).sort())
    .toEqual([["confirmed", "none"], ["tentative", "conflict"]]);
});

it("waits for an independent writer without repeating any transaction callback", async () => {
  const independent = createClient({ url: process.env.LIBSQL_URL! });
  const lock = await independent.transaction("write");
  const run = vi.fn(async () => queryOne("SELECT 1 AS n"));
  try {
    const pending = runWithDatabaseTransaction(run);
    await new Promise<void>(resolve => setTimeout(resolve, 35));
    expect(run).not.toHaveBeenCalled();
    await lock.commit();
    await expect(pending).resolves.toMatchObject({ n: 1 });
    expect(run).toHaveBeenCalledTimes(1);
    const busyInside = vi.fn(async () => { throw Object.assign(new Error("synthetic"), { code: "SQLITE_BUSY" }); });
    await expect(runWithDatabaseTransaction(busyInside)).rejects.toThrow("synthetic");
    expect(busyInside).toHaveBeenCalledTimes(1);
  } finally {
    lock.close();
    independent.close();
  }
});
