/** Synthetic setup only; all target follow-up and dispatch actions run in the browser. */
import { readFileSync } from "node:fs";

const databaseUrl = process.env.RUNORY_VERIFICATION_DATABASE_URL;
const apiUrl = new URL(process.env.RUNORY_API_BASE ?? "http://invalid.local");
if (process.env.RUNORY_ISOLATED_VERIFICATION !== "true" || !databaseUrl?.startsWith("file:")
  || process.env.LIBSQL_URL !== databaseUrl || process.env.LIBSQL_AUTH_TOKEN
  || apiUrl.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(apiUrl.hostname)) {
  throw new Error("Call fixtures require isolated verification and its matching local file: database and loopback server.");
}

const input = JSON.parse(readFileSync(0, "utf8")) as { workspaceId: string; actorId: string; runToken: string; date: string };
if (!input.workspaceId || !input.actorId || !/^G2CALL-[a-zA-Z0-9-]+$/.test(input.runToken)
  || !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("Invalid synthetic call fixture input.");

// The database/provider runtime is loaded only after isolation has been verified.
const { createRecord, createVisit, createVoiceWorkOrder, db, getRecords, getScheduleEntryPage, ingestVoiceEvent, triageWorkOrder, upsertVoiceCall } = await import("@runory/platform-core");
try {
  const technicians = await getRecords(input.workspaceId, "technician", { filters: { name: "David Park" }, limit: 2 });
  if (technicians.length !== 1 || !technicians[0].resource_id) throw new Error("The synthetic fixture requires exactly one linked David Park technician.");
  const technician = technicians[0];
  const day = new Date(input.date + "T00:00");
  if (!Number.isFinite(day.getTime())) throw new Error("Invalid fixture date.");
  let freeDay = false;
  for (let attempt = 0; attempt < 14; attempt += 1) {
    const from = new Date(day); from.setHours(7);
    const to = new Date(day); to.setHours(13);
    const bookings = await getScheduleEntryPage(input.workspaceId, { resourceId: String(technician.resource_id), from: from.toISOString(), to: to.toISOString(), overlap: true, limit: 1 });
    if (!bookings.entries.length && !bookings.hasMore) { freeDay = true; break; }
    day.setDate(day.getDate() + 1);
  }
  if (!freeDay) throw new Error("No isolated fixture window found.");
  const at = (hour: number) => { const value = new Date(day); value.setHours(hour); return value.toISOString(); };
  const actor = { type: "user" as const, id: input.actorId };

  // The comparison needs an existing calendar row for this resource. Create
  // a different, fully dispatched synthetic job outside the requested window.
  const priorOrder = await createRecord(input.workspaceId, "work_order", {
    title: `${input.runToken} earlier synthetic job`, work_order_number: `WO-${input.runToken}-PRIOR`,
    status: "new", priority: "medium", source: "manual",
  });
  const triaged = await triageWorkOrder(input.workspaceId, String(priorOrder.id), actor, Number(priorOrder.aggregate_version ?? 1));
  await createVisit(input.workspaceId, String(priorOrder.id), actor, triaged.newVersion, {
    technicianId: String(technician.id), scheduledStart: at(8), scheduledEnd: at(9), notes: "Synthetic G2 calendar context",
  });

  const providerCallId = `${input.runToken}-synthetic-call`;
  const callerPhone = "+12025550142";
  const call = await upsertVoiceCall(input.workspaceId, { providerCallId, callerPhone });
  await ingestVoiceEvent(input.workspaceId, {
    eventId: `${input.runToken}-analyzed`, providerCallId, eventType: "call_analyzed", status: "analyzed", sequence: 1,
    startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), durationSeconds: 60,
    transcript: "Synthetic customer asks for a service visit. Site access needs a callback.",
    summary: `${input.runToken} synthetic intake; clarify site access before dispatch.`,
  });
  const work = await createVoiceWorkOrder(input.workspaceId, {
    providerCallId, callerPhone, contactName: `${input.runToken} synthetic caller`,
    serviceAddress: `${input.runToken} Synthetic Verification Warehouse`, serviceCategory: "HVAC",
    issueDescription: `${input.runToken} synthetic service request`, urgency: "medium",
    confirmedFields: ["serviceAddress", "serviceCategory", "urgency", "issueDescription"],
    // No customer email, external provider or notification delivery is involved.
  }, { provider: "retell", providerCallId, integrationPrincipalId: "integration:isolated-browser-fixture" }, `${input.runToken}-create-work`);
  const pad = (value: number) => String(value).padStart(2, "0");
  process.stdout.write(JSON.stringify({
    callId: String(call.id), workOrderId: String(work.workOrderId), technicianId: String(technician.id), resourceId: String(technician.resource_id),
    date: `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`, from: "10:00", to: "12:00", startsAt: at(10), endsAt: at(11),
  }) + "\n");
} finally {
  db.close();
}
