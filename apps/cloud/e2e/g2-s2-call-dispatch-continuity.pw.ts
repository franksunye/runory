import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { clickAndAwaitPost, ensureFsmRoleAssignments, expectRecordStatus, findVisitForWorkOrder, getRecord, resolveWorkspace, switchPersona, syncPackPermissionGroups, uniqueDispatchWindow } from "./_helpers";

interface CallFixture {
  callId: string;
  workOrderId: string;
  technicianId: string;
  resourceId: string;
  date: string;
  from: string;
  to: string;
  startsAt: string;
  endsAt: string;
}

function isolatedFixtureEnvironment() {
  const env = { ...process.env };
  const base = new URL(env.RUNORY_API_BASE ?? "http://invalid.local");
  if (env.RUNORY_ISOLATED_VERIFICATION !== "true" || !env.RUNORY_VERIFICATION_DATABASE_URL?.startsWith("file:")
    || env.LIBSQL_URL !== env.RUNORY_VERIFICATION_DATABASE_URL || env.LIBSQL_AUTH_TOKEN
    || base.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) {
    throw new Error("The call journey requires the isolated release harness with its matching local file: database.");
  }
  return env;
}

test.describe("G2-S2 call follow-up and dispatch continuity", () => {
  test.beforeAll(() => {
    isolatedFixtureEnvironment();
    syncPackPermissionGroups();
  });

  test("dispatcher persists a call follow-up and books its proposed visit through the work order", async ({ page }) => {
    test.setTimeout(180_000);
    const runToken = `G2CALL-${Date.now()}`;
    await switchPersona(page, "dev-local-owner");
    const workspace = await resolveWorkspace(page);
    await ensureFsmRoleAssignments(page, workspace.workspaceId);

    const fixture = await test.step("Prepare an isolated synthetic call and existing calendar context", async () => {
      const installed = await page.request.post(`/api/workspaces/${workspace.workspaceId}/packs/voice-intake-poc-pack/install`, {
        data: { includeDemoData: false }, headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      expect(installed.ok(), `install the optional Voice Intake pack: ${await installed.text()}`).toBeTruthy();
      const groupsResponse = await page.request.get(`/api/workspaces/${workspace.workspaceId}/permission-groups`);
      const peopleResponse = await page.request.get(`/api/workspaces/${workspace.workspaceId}/people`);
      expect(groupsResponse.ok()).toBeTruthy();
      expect(peopleResponse.ok()).toBeTruthy();
      const groups = (await groupsResponse.json()).data as Array<{ id: string; groupKey: string; packId: string }>;
      const people = (await peopleResponse.json()).data as Array<{ id: string; displayName: string }>;
      const operator = groups.find(group => group.packId === "voice-intake-poc-pack" && group.groupKey === "voice_intake_operator");
      const dispatcher = people.find(person => person.displayName === "Lisa Wang");
      expect(operator?.id).toBeTruthy();
      expect(dispatcher?.id).toBeTruthy();
      const assignment = await page.request.post(`/api/workspaces/${workspace.workspaceId}/permission-groups/${operator!.id}/assignments`, {
        data: { userId: dispatcher!.id }, headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      expect(assignment.ok(), "dispatcher receives the explicit call reviewer role").toBeTruthy();
      const me = await page.request.get("/api/auth/me");
      expect(me.ok()).toBeTruthy();
      const actorId = (await me.json()).data.principal.userId as string;
      const seeded = execFileSync(process.execPath, ["--import", "tsx", "e2e/fixtures/seed-call-dispatch.mts"], {
        cwd: resolve(__dirname, ".."), env: isolatedFixtureEnvironment(), encoding: "utf8", timeout: 30_000,
        input: JSON.stringify({ workspaceId: workspace.workspaceId, actorId, runToken, date: uniqueDispatchWindow().start.slice(0, 10) }),
      });
      return JSON.parse(seeded.trim().split("\n").at(-1)!) as CallFixture;
    });

    await switchPersona(page, "persona:dispatcher");
    const callPath = `/w/${workspace.workspaceSlug}/calls/${fixture.callId}`;
    await page.goto(callPath, { waitUntil: "domcontentloaded" });

    await test.step("Save, reload, start and complete the human follow-up", async () => {
      const panel = page.getByRole("region", { name: /^(Human follow-up|人工跟进)$/ });
      await panel.getByRole("button", { name: /^(Add follow-up|添加跟进)$/ }).click();
      const reason = `${runToken} confirm site access`;
      await panel.getByLabel(/^(Next step|需要处理什么)$/).fill(reason);
      await panel.getByLabel(/^(Callback window \(optional\)|回访时间（选填）)$/).fill("Before dispatch");
      await clickAndAwaitPost(page, /^(Save follow-up|保存跟进)$/, `/calls/${fixture.callId}/follow-ups`);
      await expect(panel.getByText(reason, { exact: true })).toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(panel.getByText(reason, { exact: true })).toBeVisible();
      expect((await getRecord(page, workspace.workspaceId, "voice_call", fixture.callId)).review_status).toBe("needs_review");
      await clickAndAwaitPost(page, /^(Start follow-up|开始处理)$/, `/calls/${fixture.callId}/follow-ups`);
      await expect(panel.getByText(/^(In progress|处理中)$/)).toBeVisible();
      await clickAndAwaitPost(page, /^(Complete|完成跟进)$/, `/calls/${fixture.callId}/follow-ups`);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(panel.getByText(/^(Completed|已完成)$/)).toBeVisible();
      await expect(page.locator("article > header").getByText(/^(Resolved|已处理)$/)).toBeVisible();
      expect((await getRecord(page, workspace.workspaceId, "voice_call", fixture.callId)).review_status).toBe("resolved");
      await page.getByRole("link", { name: /^(All calls|所有来电)$/ }).click();
      const callRow = page.locator(`a[href$="/calls/${fixture.callId}"]`);
      await expect(callRow.getByText(/^(Resolved|已处理)$/)).toBeVisible();
      await callRow.click();
    });

    await test.step("Carry the calendar candidate into the real dispatch form", async () => {
      const comparison = page.getByRole("heading", { name: /^(Compare time slots|比较上门时段)$/ }).locator("..");
      await comparison.getByLabel(/^(Service date|服务日期)$/).fill(fixture.date);
      await comparison.getByLabel(/^(Window starts|客户最早时间)$/).fill(fixture.from);
      await comparison.getByLabel(/^(Window ends|客户最晚时间)$/).fill(fixture.to);
      await comparison.getByLabel(/^(Visit length \(minutes\)|服务时长（分钟）)$/).fill("60");
      await comparison.getByRole("button", { name: /^(Check schedule|查询排班)$/ }).click();
      const candidate = comparison.locator("details").filter({ hasText: "David Park" });
      await expect(candidate).toHaveCount(1);
      await candidate.locator("summary").click();
      const choose = candidate.getByRole("link", { name: /^(Review and dispatch|采用此时段，前往确认)$/ });
      const target = new URL((await choose.getAttribute("href"))!, "http://fixture.test");
      expect(target.searchParams.get("resourceId")).toBe(fixture.resourceId);
      expect(target.searchParams.get("startsAt")).toBe(fixture.startsAt);
      expect(target.searchParams.get("endsAt")).toBe(fixture.endsAt);
      expect(target.searchParams.get("fromCall")).toBe(fixture.callId);
      await choose.click();
      await expect(page).toHaveURL(new RegExp(`/work-orders/${fixture.workOrderId}\\?`));
      const form = page.locator('section[aria-labelledby="plan-dispatch-title"]');
      await expect(form.getByLabel(/^(Technician|技师)/)).toHaveValue(fixture.technicianId);
      await expect(form.getByLabel(/^(Scheduled start|计划开始时间)$/)).toHaveValue(`${fixture.date}T10:00`);
      await expect(form.getByLabel(/^(Scheduled end|计划结束时间)$/)).toHaveValue(`${fixture.date}T11:00`);
      await expect(form.getByRole("button", { name: /^(Dispatch visit|确认派工)$/ })).toBeDisabled();
      await expectRecordStatus(page, workspace.workspaceId, "work_order", fixture.workOrderId, "new");
    });

    let visitId = "";
    let scheduleEntryId = "";
    await test.step("Triage and dispatch through governed browser actions", async () => {
      await clickAndAwaitPost(page, /^(Accept for planning|受理并进入计划)$/, "/commands/work_order.triage");
      await expectRecordStatus(page, workspace.workspaceId, "work_order", fixture.workOrderId, "triaged");
      const form = page.locator('section[aria-labelledby="plan-dispatch-title"]');
      await expect(form.getByLabel(/^(Technician|技师)/)).toHaveValue(fixture.technicianId);
      await expect(form.getByRole("button", { name: /^(Dispatch visit|确认派工)$/ })).toBeEnabled();
      // The command only acknowledges creation. The UI verifies the Visit's
      // exact slot separately before presenting a confirmed dispatch.
      const [schedule] = await Promise.all([
        page.waitForResponse(response => {
          const url = new URL(response.url());
          return response.request().method() === "GET" && url.pathname.endsWith("/planning/entries")
            && url.searchParams.get("subjectType") === "service_visit"
            && url.searchParams.get("from") === fixture.startsAt && url.searchParams.get("to") === fixture.endsAt;
        }, { timeout: 30_000 }),
        clickAndAwaitPost(page, /^(Dispatch visit|确认派工)$/, "/commands/work_order.create_visit"),
      ]);
      expect(schedule.ok(), "the proposed slot was verified by the planning API").toBeTruthy();
      await expect(page.getByText(/^(Visit created and schedule confirmed\.|上门记录已创建，排期已确认。)$/)).toBeVisible();
      await expectRecordStatus(page, workspace.workspaceId, "work_order", fixture.workOrderId, "planned");
      visitId = await findVisitForWorkOrder(page, workspace.workspaceId, fixture.workOrderId);
      const visit = await getRecord(page, workspace.workspaceId, "service_visit", visitId);
      expect(visit).toMatchObject({ technician_id: fixture.technicianId, scheduled_start: fixture.startsAt, scheduled_end: fixture.endsAt, work_order_id: fixture.workOrderId });
      expect(visit.schedule_entry_id).toBeTruthy();
      scheduleEntryId = String(visit.schedule_entry_id);
      // Normal work-order dispatch deliberately leaves the old direct call
      // pointer empty. The UI must follow the real work-order association.
      expect((await getRecord(page, workspace.workspaceId, "voice_call", fixture.callId)).service_visit_id ?? null).toBeNull();
    });

    await test.step("Return to the same call and find the persisted visit and calendar backlink", async () => {
      await page.getByRole("link", { name: /^(Return to call|返回来电)(?:\s*→)?$/ }).click();
      await expect(page).toHaveURL(new RegExp(`/calls/${fixture.callId}$`));
      await expect(page.getByRole("link", { name: /^(Visit record|查看上门记录)$/ })).toHaveAttribute("href", new RegExp(`/service-visits/${visitId}$`));
      await expect(page.getByText(/^(Schedule confirmed|排期已确认)$/)).toBeVisible();
      await expect(page.getByRole("heading", { name: /^(Compare time slots|比较上门时段)$/ })).toHaveCount(0);
      await Promise.all([
        page.waitForURL(url => url.pathname.endsWith("/planning")
          && url.searchParams.get("entry") === scheduleEntryId
          && url.searchParams.get("at") === fixture.startsAt, { waitUntil: "domcontentloaded", timeout: 30_000 }),
        page.getByRole("link", { name: /^(Open dispatch calendar|查看调度日历)$/ }).click(),
      ]);
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.locator(`dialog a[href$="/calls/${fixture.callId}"]`)).toBeVisible();
    });
  });
});
