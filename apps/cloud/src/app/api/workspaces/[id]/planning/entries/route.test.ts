import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getScheduleEntryPage, resolveUserResourceIds, readPlanningBusinessContext, queryAll, type ScheduleEntry } from "@runory/platform-core";
import { GET } from "./route";
import { readDemoTechnicianPortraits } from "@/lib/demo-technician-portraits";

vi.mock("@/lib/demo-technician-portraits", () => ({
  readDemoTechnicianPortraits: vi.fn(async () => new Map()),
}));

vi.mock("@/lib/auth", () => ({
  requireWorkspaceContext: async () => ({ workspaceId: "ws", ctx: { principal: { userId: "me" } } }),
}));
vi.mock("@runory/platform-core", async importOriginal => ({
  ...await importOriginal<typeof import("@runory/platform-core")>(),
  getScheduleEntryPage: vi.fn(),
  resolveUserResourceIds: vi.fn(),
  hasOperationalTeamAccess: vi.fn(async () => false),
  readPlanningBusinessContext: vi.fn(async () => new Map()),
  queryAll: vi.fn(async () => []),
}));

afterEach(() => vi.resetAllMocks());

describe("planning entry completeness", () => {
  it("flags a truncated resource even when the combined result is below the global cap", async () => {
    vi.mocked(resolveUserResourceIds).mockResolvedValue(["mine-a", "mine-b"]);
    vi.mocked(getScheduleEntryPage)
      .mockResolvedValueOnce({ entries: [], hasMore: true })
      .mockResolvedValueOnce({ entries: [], hasMore: false });
    const request = new NextRequest("https://example.test/api/workspaces/ws/planning/entries?overlap=true");
    const response = await GET(request, { params: Promise.resolve({ id: "ws" }) });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ entries: [], total: 0, truncated: true });
    expect(vi.mocked(getScheduleEntryPage).mock.calls.map(([, filter]) =>
      [filter.resourceId, filter.overlap, filter.limit])).toEqual([["mine-a", true, 1000], ["mine-b", true, 1000]]);
  });
});


describe("Planning site and subject disclosure", () => {
  const entry: ScheduleEntry = { id: "schedule-one", workspaceId: "ws", subjectType: "service_visit", subjectId: "visit-one", resourceId: "mine-a",
    startAt: "2026-12-12T01:00:00Z", endAt: "2026-12-12T02:00:00Z", timezone: "Asia/Shanghai", status: "confirmed",
    locationType: "service_site", locationId: "private-site", latitude: 37.77, longitude: -122.41,
    conflictState: "none", version: 1, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  const context = { subjectName: "Inspect drain line", businessStatus: null, subjectStatus: "scheduled", customerName: null, locationName: null,
    workOrderNumber: "WO-ACME-101", address: null, locationVisible: false };
  async function response(schedule = entry, resourceAvatar: string | null = null) {
    vi.mocked(resolveUserResourceIds).mockResolvedValue(["mine-a"]);
    vi.mocked(queryAll).mockResolvedValue([{ id: "mine-a", display_name: "Mia Torres", resource_type: "technician", avatar_url: resourceAvatar }]);
    vi.mocked(getScheduleEntryPage).mockResolvedValue({ entries: [schedule], hasMore: false });
    const result = await GET(new NextRequest("https://example.test/api/workspaces/ws/planning/entries"), { params: Promise.resolve({ id: "ws" }) });
    expect(result.status).toBe(200);
    return (await result.json()).data;
  }
  it("redacts a denied site ID and coordinates along with its name/address", async () => {
    vi.mocked(readPlanningBusinessContext).mockResolvedValue(new Map([[entry.id, context]]));
    expect((await response()).entries[0]).toMatchObject({ subjectName: "Inspect drain line", locationType: null, locationId: null, latitude: null, longitude: null, locationName: null, address: null });
  });
  it("removes the complete schedule entry when its subject is hidden, deleted or unsupported", async () => {
    vi.mocked(readPlanningBusinessContext).mockResolvedValue(new Map([[entry.id, null]]));
    expect(await response()).toMatchObject({ entries: [], total: 0 });
    expect(readDemoTechnicianPortraits).toHaveBeenCalledWith("ws", []);
  });
  it("retains independently supplied coordinates with no linked service-site record", async () => {
    vi.mocked(readPlanningBusinessContext).mockResolvedValue(new Map([[entry.id, context]]));
    expect((await response({ ...entry, locationType: null, locationId: null })).entries[0]).toMatchObject({ latitude: 37.77, longitude: -122.41 });
  });
  it("projects the bound Demo portrait for a visible schedule-only technician", async () => {
    vi.mocked(readPlanningBusinessContext).mockResolvedValue(new Map([[entry.id, context]]));
    vi.mocked(readDemoTechnicianPortraits).mockResolvedValue(new Map([["mine-a", { technicianId: "tech_mia", avatarUrl: "/demo/portraits/mia-torres.png" }]]));
    expect((await response()).entries[0]).toMatchObject({ resourceName: "Mia Torres", resourceAvatarUrl: "/demo/portraits/mia-torres.png" });
    expect(readDemoTechnicianPortraits).toHaveBeenCalledWith("ws", ["mine-a"]);
  });
  it("retains an existing linked user portrait without requesting a Demo fallback", async () => {
    vi.mocked(readPlanningBusinessContext).mockResolvedValue(new Map([[entry.id, context]]));
    expect((await response(entry, "/custom/person.png")).entries[0]).toMatchObject({ resourceAvatarUrl: "/custom/person.png" });
    expect(readDemoTechnicianPortraits).toHaveBeenCalledWith("ws", []);
  });
});
