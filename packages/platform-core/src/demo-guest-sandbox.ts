import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { CommandEnvelope } from "./command-runtime";
import { InvalidInputError, NotFoundError, RateLimitError } from "./context";
import type { createVisit } from "./fsm-commands";

const TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 100;
const MAX_PLANS = 6;
const COMMAND = "work_order.create_visit";
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

// No tenant, user, record, or time window is imported from the application.
function syntheticWorkspace(now: number) {
  const tomorrow = new Date(now);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const slot = (hour: number) => Object.freeze({
    scheduledStart: new Date(tomorrow.setUTCHours(hour, 0, 0, 0)).toISOString(),
    scheduledEnd: new Date(tomorrow.setUTCHours(hour + 1, 0, 0, 0)).toISOString(),
  });
  return Object.freeze({
    workspaceId: `ws_demo_guest_${randomUUID()}`,
    dispatcherId: `usr_demo_guest_${randomUUID()}`,
    role: "dispatcher" as const,
    workOrderId: `wo_demo_guest_${randomUUID()}`,
    workOrderVersion: 1,
    technicianId: `tech_demo_guest_${randomUUID()}`,
    slots: Object.freeze({ morning: slot(9), afternoon: slot(14) }),
  });
}

type Workspace = ReturnType<typeof syntheticWorkspace>;
type Slot = keyof Workspace["slots"];
type VisitInput = NonNullable<Parameters<typeof createVisit>[4]> & { workOrderId: string };

interface Session {
  workspace: Workspace;
  expiresAt: number;
  plansLeft: number;
  pending?: { id: string; slot: Slot };
  confirmedSlot?: Slot;
}

/**
 * Internal, single-process prototype. A guest token is never a SaaS session.
 * State expires on access and is reclaimed on admission or process exit.
 * No service adapter, HTTP route, persistence, or command execution is wired.
 * Before exposing this flow, bind it to isolated storage and enforce admission
 * limits across instances. The future adapter must resolve the current guest
 * and execute through the governed createVisit path with permission and audit
 * checks. A returned envelope is a preview, never an execution credential.
 */
export function createDemoGuestSandbox() {
  const sessions = new Map<string, Session>();

  function resolve(token: string) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFoundError();
    const key = digest(token);
    const session = sessions.get(key);
    if (!session || session.expiresAt <= Date.now()) {
      sessions.delete(key);
      throw new NotFoundError();
    }
    return session;
  }

  function issue(expiresAt: number, plansLeft: number) {
    const token = randomBytes(32).toString("base64url");
    sessions.set(digest(token), { workspace: syntheticWorkspace(Date.now()), expiresAt, plansLeft });
    return { token, expiresAt };
  }

  return {
    start() {
      const now = Date.now();
      for (const [key, session] of sessions) {
        if (session.expiresAt <= now) sessions.delete(key);
      }
      if (sessions.size >= MAX_SESSIONS) throw new RateLimitError();
      return issue(now + TTL_MS, MAX_PLANS);
    },

    read(token: string) {
      return resolve(token).workspace;
    },

    // Refresh the view without reissuing a proposal ID or a command preview.
    progress(token: string) {
      const { pending, confirmedSlot, plansLeft, expiresAt } = resolve(token);
      const phase = confirmedSlot ? "confirmed" : pending ? "proposed" : plansLeft ? "preview" : "exhausted";
      return Object.freeze({ phase, slot: confirmedSlot ?? pending?.slot ?? null, plansLeft, expiresAt });
    },

    reset(token: string) {
      const { expiresAt, plansLeft } = resolve(token);
      sessions.delete(digest(token));
      // A clean overlay rotates all identifiers without renewing the deadline or quota.
      return issue(expiresAt, plansLeft);
    },

    revoke(token: string) {
      resolve(token);
      sessions.delete(digest(token));
    },

    propose(token: string, request: unknown) {
      const session = resolve(token);
      const { workspace } = session;
      if (session.confirmedSlot || !session.plansLeft) throw new RateLimitError();
      if (!request || typeof request !== "object" || Array.isArray(request)) throw new InvalidInputError();
      const { commandType, workOrderId, technicianId, slot } = request as Record<string, unknown>;
      if (Reflect.ownKeys(request).length !== 4
        || !["commandType", "workOrderId", "technicianId", "slot"].every(key => Object.hasOwn(request, key))
        || commandType !== COMMAND || workOrderId !== workspace.workOrderId
        || technicianId !== workspace.technicianId || (slot !== "morning" && slot !== "afternoon")) {
        throw new InvalidInputError("Select a supported demo visit");
      }

      session.plansLeft--;
      session.pending = { id: randomUUID(), slot };
      return { proposalId: session.pending.id, commandType, workOrderId, technicianId, ...workspace.slots[slot] };
    },

    confirm(token: string, proposalId: string) {
      const session = resolve(token);
      const { pending, workspace } = session;
      if (!pending || pending.id !== proposalId) throw new NotFoundError();
      session.pending = undefined;
      session.confirmedSlot = pending.slot;
      return {
        commandId: `cmd_demo_guest_${pending.id}`,
        workspaceId: workspace.workspaceId,
        actor: { type: "user", id: workspace.dispatcherId },
        commandType: COMMAND,
        aggregateType: "work_order",
        aggregateId: workspace.workOrderId,
        expectedVersion: workspace.workOrderVersion,
        input: {
          workOrderId: workspace.workOrderId,
          technicianId: workspace.technicianId,
          ...workspace.slots[pending.slot],
        },
        occurredAt: new Date().toISOString(),
      } satisfies CommandEnvelope<VisitInput>;
    },
  };
}
