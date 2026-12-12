import { test, expect } from "@playwright/test";
import { REPAIR_EVALUATION_BRIEF, REPAIR_VARIANTS } from "../src/lib/repair-workflow-content";

test("public repair briefs include the selected handoff and shared approval steps", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/en/templates/repair-work-order");
  await page.getByRole("link", { name: "Use the evaluation brief" }).click();
  for (const variant of REPAIR_VARIANTS) {
    const card = page.getByRole("article").filter({ hasText: variant.title });
    await card.getByRole("button", { name: "Copy " + variant.label + " brief" }).click();
    await expect(card.getByRole("status")).toHaveText("Copied with the shared instructions.");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(variant.brief + "\n\n" + REPAIR_EVALUATION_BRIEF);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("manual copy preserves the whole brief if clipboard access is unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.goto("/en/templates/repair-work-order#evaluation-brief");
  await page.getByRole("button", { name: "Copy dispatcher brief" }).click();
  await expect(page.getByLabel("Select and copy the full brief")).toHaveValue(REPAIR_VARIANTS[1].brief + "\n\n" + REPAIR_EVALUATION_BRIEF);
});

test("follow the public guide from the solution to the dispatcher brief", async ({ page }) => {
  await page.goto("/en/solutions/repair-job-management");
  await page.getByRole("link", { name: "Follow the AI setup guide" }).click();
  await expect(page).toHaveURL(/\/en\/guides\/assemble-repair-software-with-ai$/);
  await page.getByText("Optional dispatcher setup", { exact: false }).click();
  await expect(page.getByText("work_order.form.basic_fields.after", { exact: true })).toBeVisible();
  await expect(page.getByText("tentative", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link", { name: "Get the dispatcher brief" }).click();
  await expect(page).toHaveURL(/\/en\/templates\/repair-work-order#dispatcher-brief$/);
  await expect(page.getByRole("button", { name: "Copy dispatcher brief" })).toBeInViewport();
});
