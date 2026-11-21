// Against `npm run e2e:mock` only (the mock API, which can want a token and lacks "missing-…"
// runs): the API token dialog on a server that wants one, and a page whose data is missing.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

test.describe.configure({ mode: "serial" }); // the token is the mock server's, shared

async function expectAccessible(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
  expect(bad, `axe on ${where}`).toEqual([]);
}

test("asks for the API token when the server wants one, again for a wrong one, then loads", async ({
  page,
  request,
}) => {
  await request.post("/api/__mock/token", { data: { token: "s3cret" } });
  try {
    await page.goto("/#/runs");
    const dialog = page.getByRole("dialog", { name: "This server needs its API token" });
    await expect(dialog).toBeVisible();
    await expectAccessible(page, "the token dialog");
    await dialog.getByLabel("API token").fill("wrong");
    await dialog.getByRole("button", { name: "Send again with the token" }).click();
    await expect(dialog.getByText(/that token was refused/)).toBeVisible();
    await dialog.getByLabel("API token").fill("s3cret");
    await dialog.getByRole("button", { name: "Send again with the token" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Every evaluation, newest first/)).toBeVisible();
  } finally {
    await request.post("/api/__mock/token", { data: { token: null } });
  }
});

test("says a run the server does not have is missing, under the page's title", async ({ page }) => {
  await page.goto("/#/runs/missing-run");
  await expect(page.getByRole("heading", { level: 1, name: "Run" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("unknown run missing-run");
  await expect(page).toHaveTitle("Run · Agentic Extractor");
  await expectAccessible(page, "a missing run");
});
