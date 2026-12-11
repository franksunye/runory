import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getScheduleEntryPage, resolveUserResourceIds } from "@runory/platform-core";
import { GET } from "./route";

vi.mock("@/lib/auth", () => ({
  requireWorkspaceContext: async () => ({ workspaceId: "ws", ctx: { principal: { userId: "me" } } }),
}));
vi.mock("@runory/platform-core", async importOriginal => ({
  ...await importOriginal<typeof import("@runory/platform-core")>(),
  getScheduleEntryPage: vi.fn(),
  resolveUserResourceIds: vi.fn(),
  hasOperationalTeamAccess: vi.fn(async () => false),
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
