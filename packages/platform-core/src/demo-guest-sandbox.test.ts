import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvalidInputError, NotFoundError, RateLimitError } from "./context";
import { createDemoGuestSandbox } from "./demo-guest-sandbox";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T23:55:00Z"));
});
afterEach(() => { vi.useRealTimers(); });

function fixture() {
  const sandbox = createDemoGuestSandbox();
  const { token, expiresAt } = sandbox.start();
  const workspace = sandbox.read(token);
  const { workOrderId, technicianId } = workspace;
  const visit = { commandType: "work_order.create_visit", workOrderId, technicianId, slot: "morning" };
  return { sandbox, token, expiresAt, workspace, visit };
}

describe("isolated synthetic guest sandbox", () => {
  it("resolves only its own opaque tokens, never workspace IDs or SaaS credentials", () => {
    const { sandbox, token, workspace } = fixture();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(workspace)).not.toContain(token);
    expect(workspace.role).toBe("dispatcher");
    expect(() => createDemoGuestSandbox().read(token)).toThrow(NotFoundError);
    for (const invalid of ["", "saas_session", workspace.workspaceId, workspace.dispatcherId, token + "x"]) {
      expect(() => sandbox.read(invalid)).toThrow(NotFoundError);
    }
    expect(() => Object.assign(workspace, { workspaceId: "ws_real" })).toThrow();
    expect(() => Object.assign(workspace.slots.morning, { scheduledStart: "now" })).toThrow();
  });

  it("denies foreign resources, unknown commands, arbitrary windows and overposted authority", () => {
    const { sandbox, token, visit } = fixture();
    const other = sandbox.read(sandbox.start().token);
    for (const request of [
      null, [], {}, { ...visit, role: "owner" }, { ...visit, workspaceId: "ws_real" },
      { ...visit, actor: { type: "system" } }, { ...visit, commandType: "quote.approve" },
      { ...visit, commandType: "work_order.cancel" }, { ...visit, notes: "customer input" },
      { ...visit, slot: "__proto__" }, { ...visit, slot: "2026-12-31T23:00:00Z" },
      { ...visit, workOrderId: "wo_real" }, { ...visit, workOrderId: other.workOrderId },
      { ...visit, technicianId: other.technicianId }, { ...visit, technicianId: "tech_real" },
    ]) {
      expect(() => sandbox.propose(token, request)).toThrow(InvalidInputError);
    }
  });

  it("hands off only the latest confirmed plan, once, with the original server scope", () => {
    const { sandbox, token, visit, workspace } = fixture();
    const other = sandbox.start().token;
    const first = sandbox.propose(token, visit);
    const next = sandbox.propose(token, { ...visit, slot: "afternoon" });
    expect(() => sandbox.confirm(token, first.proposalId)).toThrow(NotFoundError);
    expect(() => sandbox.confirm(other, next.proposalId)).toThrow(NotFoundError);
    Object.assign(next, { technicianId: "tech_real", scheduledEnd: "later" });
    const command = sandbox.confirm(token, next.proposalId);
    expect(command).toMatchObject({
      commandType: visit.commandType, workspaceId: workspace.workspaceId,
      actor: { type: "user", id: workspace.dispatcherId },
      aggregateType: "work_order", aggregateId: visit.workOrderId, expectedVersion: 1,
      input: {
        workOrderId: visit.workOrderId, technicianId: visit.technicianId,
        scheduledStart: "2027-01-01T14:00:00.000Z", scheduledEnd: "2027-01-01T15:00:00.000Z",
      },
    });
    expect(() => sandbox.confirm(token, next.proposalId)).toThrow(NotFoundError);
    expect(() => sandbox.propose(token, visit)).toThrow(RateLimitError);
  });

  it("restores read-only progress without echoing credentials, proposal IDs or commands", () => {
    const { sandbox, token, expiresAt, visit } = fixture();
    const other = sandbox.start().token;
    const initial = { phase: "preview", slot: null, plansLeft: 6, expiresAt };
    expect(sandbox.progress(token)).toStrictEqual(initial);
    const plan = sandbox.propose(token, visit);
    const progress = sandbox.progress(token);
    expect(progress).toStrictEqual({ phase: "proposed", slot: "morning", plansLeft: 5, expiresAt });
    expect(() => Object.assign(progress, { plansLeft: 100 })).toThrow();
    sandbox.confirm(token, plan.proposalId);
    expect(sandbox.progress(token)).toStrictEqual({ ...progress, phase: "confirmed" });
    expect(sandbox.progress(other)).toStrictEqual(initial);
    sandbox.revoke(token);
    expect(() => sandbox.progress(token)).toThrow(NotFoundError);
  });

  it("allows a fresh proposal after confirmation and reset within the original budget and deadline", () => {
    const { sandbox, token, expiresAt, visit } = fixture();
    const original = sandbox.propose(token, visit);
    sandbox.confirm(token, original.proposalId);
    vi.setSystemTime(expiresAt - 1000);
    const fresh = sandbox.reset(token);
    expect(() => sandbox.progress(token)).toThrow(NotFoundError);
    expect(sandbox.progress(fresh.token)).toStrictEqual({ phase: "preview", slot: null, plansLeft: 5, expiresAt });
    const { workOrderId, technicianId } = sandbox.read(fresh.token);
    const request = { ...visit, workOrderId, technicianId, slot: "afternoon" };
    for (let i = 0; i < 4; i++) sandbox.propose(fresh.token, request);
    const last = sandbox.propose(fresh.token, request);
    expect(() => sandbox.propose(fresh.token, request)).toThrow(RateLimitError);
    expect(() => sandbox.confirm(fresh.token, original.proposalId)).toThrow(NotFoundError);
    expect(sandbox.progress(fresh.token)).toStrictEqual({ phase: "proposed", slot: "afternoon", plansLeft: 0, expiresAt });
    expect(sandbox.confirm(fresh.token, last.proposalId).aggregateId).toBe(workOrderId);
    const final = sandbox.reset(fresh.token);
    expect(sandbox.progress(final.token)).toStrictEqual({ phase: "exhausted", slot: null, plansLeft: 0, expiresAt });
    const next = sandbox.read(final.token);
    expect(() => sandbox.propose(final.token, {
      ...visit, workOrderId: next.workOrderId, technicianId: next.technicianId,
    })).toThrow(RateLimitError);
    vi.setSystemTime(expiresAt);
    expect(() => sandbox.progress(final.token)).toThrow(NotFoundError);
  });

  it("invalidates the old token, resources and pending proposal on reset or revoke without affecting peers", () => {
    const { sandbox, token, expiresAt, visit, workspace } = fixture();
    const other = sandbox.start().token;
    const peer = sandbox.read(other);
    const { proposalId } = sandbox.propose(token, visit);
    vi.setSystemTime(expiresAt - 1);
    const fresh = sandbox.reset(token);
    expect(fresh.expiresAt).toBe(expiresAt);
    expect(() => sandbox.read(token)).toThrow(NotFoundError);
    expect(() => sandbox.confirm(fresh.token, proposalId)).toThrow(NotFoundError);
    expect(() => sandbox.propose(fresh.token, visit)).toThrow(InvalidInputError);
    for (const key of ["workspaceId", "dispatcherId", "workOrderId", "technicianId"] as const) {
      expect(sandbox.read(fresh.token)[key]).not.toBe(workspace[key]);
    }
    sandbox.revoke(fresh.token);
    expect(() => sandbox.reset(fresh.token)).toThrow(NotFoundError);
    expect(() => sandbox.read(fresh.token)).toThrow(NotFoundError);
    expect(sandbox.read(other)).toEqual(peer);
  });

  it("expires at 30 minutes even with a pending proposal and recent activity", () => {
    const { sandbox, token, expiresAt, visit } = fixture();
    expect(expiresAt - Date.now()).toBe(30 * 60 * 1000);
    vi.setSystemTime(expiresAt - 1);
    const { proposalId } = sandbox.propose(token, visit);
    vi.setSystemTime(expiresAt);
    expect(() => sandbox.confirm(token, proposalId)).toThrow(NotFoundError);
    expect(() => sandbox.propose(token, visit)).toThrow(NotFoundError);
    expect(() => sandbox.reset(token)).toThrow(NotFoundError);
  });

  it("reclaims expired capacity without evicting active peers", () => {
    const { sandbox, token, expiresAt, workspace } = fixture();
    for (let i = 1; i < 100; i++) sandbox.start();
    expect(() => sandbox.start()).toThrow(RateLimitError);
    expect(sandbox.read(token)).toEqual(workspace);
    vi.setSystemTime(expiresAt);
    expect(sandbox.start().token).toBeTruthy();
  });
});
