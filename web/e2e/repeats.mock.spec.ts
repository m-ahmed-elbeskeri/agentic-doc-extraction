// `npm run e2e:mock` only: a document evaluated three times, each run opened from the case report's table.
// The recorded run evaluated its case once, so its answer is turned into three runs here; the mock serves
// the recorded run of a case (?repeat=k) for the other runs.
import { expect, test } from "@playwright/test";

import { expectAccessible } from "./axe";

test("opens another run of a document from its row, says which, and comes back by link and by Back", async ({
  page,
}) => {
  await page.route(/\/api\/eval\/runs\/[^/?]+$/, async (route) => {
    const response = await route.fetch();
    const run = (await response.json()) as { cases: Record<string, unknown>[] };
    run.cases = run.cases.map((c) => {
      const once = (c.per_repeat as Record<string, unknown>[])[0]!;
      return { ...c, repeats: 3, shown_repeat: 1, per_repeat: [1, 2, 3].map((repeat) => ({ ...once, repeat })) };
    });
    await route.fulfill({ response, json: run });
  });
  await page.goto("/#/runs/demo?tab=fields");
  const runs = page.getByRole("region", { name: "Runs of this document" });
  await expect(runs.getByRole("link", { name: "Run 1" })).toHaveAttribute("aria-current", "true");

  const asked = page.waitForRequest((r) => /\/cases\/[^/]+\?repeat=2$/.test(r.url()));
  await runs.getByRole("link", { name: "Run 2" }).click();
  await asked;
  const viewing = page.getByRole("region", { name: "Viewing run 2 of 3" });
  await expect(viewing).toBeVisible();
  await expect(viewing.getByRole("heading", { name: /^Page \d+, run 2$/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Field map" })).toBeHidden();
  await expect(page).toHaveURL(/repeat=2/);
  await expectAccessible(page, "another run of a case");

  await viewing.getByRole("link", { name: "Back to run 1, the shown run" }).click();
  await expect(viewing).toBeHidden();
  await expect(page).not.toHaveURL(/repeat=/);
  await page.goBack();
  await expect(page.getByRole("region", { name: "Viewing run 2 of 3" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("region", { name: /Viewing run/ })).toBeHidden();
  await expect(runs.getByRole("link", { name: "Run 1" })).toHaveAttribute("aria-current", "true");
});
