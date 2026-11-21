// One pass through the app against a real server, offline: extract the bundled small sample in
// the Playground, evaluate the smoke dataset, open the run that makes, and open the dataset form. Each page is checked
// with axe (serious and critical violations fail), and one path is walked by keyboard alone.
// It adds a run labelled "e2e smoke" to the server's reports folder.
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

const SAMPLE = "DataExtractionSmallForTest.pdf";
const PROFILE = "offline.yaml";
const LABEL = "e2e smoke";

/** axe on the page as it is now; only the violations that matter most fail the test. */
async function expectAccessible(page: Page, where: string) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.nodes.length}): ${v.help}`);
  expect(bad, `axe on ${where}`).toEqual([]);
}

test("extract a sample, evaluate the smoke dataset, open the run", async ({ page }) => {
  await test.step("the Playground: extract a sample", async () => {
    await page.goto("/#/playground");
    await expect(page.getByRole("heading", { level: 1, name: "Playground" })).toBeVisible();
    await expectAccessible(page, "the Playground");

    await page.getByRole("combobox", { name: "or use a sample" }).selectOption(SAMPLE);
    await page.getByRole("combobox", { name: "Pipeline profile" }).selectOption(PROFILE);
    await page.getByRole("button", { name: "Extract", exact: true }).click();
    // The result: its field list and the page it was read from.
    await expect(page.getByRole("tab", { name: /Fields/ })).toBeVisible({ timeout: 3 * 60_000 });
    await expect(page.getByRole("img", { name: /page 1/ })).toBeVisible();
    await expect(page).toHaveURL(/#\/playground\?job=/);
    await expectAccessible(page, "the Playground with a result");
  });

  await test.step("by keyboard: the skip link, then the result's tabs", async () => {
    // By keyboard alone: the skip link, past the sidebar to the page's title; then on to the
    // result's tabs, which the arrow keys move along.
    // After a reload, which also shows the address brings the result back, focus starts at the top.
    await page.reload();
    await expect(page.getByRole("tab", { name: /^Fields/ })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Playground" })).toBeFocused();
    const fieldsTab = page.getByRole("tab", { name: /^Fields/ });
    for (let i = 0; i < 60 && !(await fieldsTab.evaluate((el) => el === document.activeElement)); i++)
      await page.keyboard.press("Tab");
    await expect(fieldsTab).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: /^Checks/ })).toBeFocused();
    await expect(page.getByRole("tab", { name: /^Checks/ })).toHaveAttribute("aria-selected", "true");
  });

  await test.step("Evaluate: the smoke dataset, to its run", async () => {
    await page.getByRole("link", { name: "Evaluate" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Evaluate" })).toBeVisible();
    await expectAccessible(page, "Evaluate");
    await page.getByRole("combobox", { name: "Dataset" }).selectOption("smoke.yaml");
    await page.getByRole("combobox", { name: "Pipeline profile" }).selectOption(PROFILE);
    await page.getByRole("textbox", { name: "Run label" }).fill(LABEL);
    await page.getByRole("button", { name: "Run evaluation", exact: true }).click();

    // When the evaluation is done the app opens its run.
    await expect(page).toHaveURL(/#\/runs\/[^?]+/, { timeout: 4 * 60_000 });
    await expect(page.getByRole("heading", { level: 1, name: LABEL })).toBeVisible();
    await expect(page.getByText(/(Passes|Fails) its .* gates/)).toBeVisible();
    await expectAccessible(page, "the run's Summary");
  });

  await test.step("the run: a case on its pages", async () => {
    // The smoke dataset has one case: its table is "Every metric". Its name opens its pages, with
    // the run's boxes on them, and the case's views in the sidebar on the right.
    await page.getByRole("tab", { name: /Every metric|Case by case/ }).click();
    await page.getByRole("link", { name: "Small digital form" }).click();
    await expect(page).toHaveURL(/tab=fields.*view=page|view=page.*tab=fields/);
    await expect(page.getByRole("complementary", { name: "Cases and sections" })).toBeVisible();
    await expect(page.getByRole("img", { name: /page 1/ })).toBeVisible();
    await expectAccessible(page, "a case on its pages");
  });

  await test.step("Runs: the new run listed", async () => {
    await page.getByRole("link", { name: "← All runs" }).click();
    await expect(page.getByRole("link", { name: LABEL }).first()).toBeVisible();
    await expectAccessible(page, "Runs");
  });

  await test.step("Datasets, and the dataset form", async () => {
    await page.getByRole("link", { name: "Datasets" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Datasets" })).toBeVisible();
    await expectAccessible(page, "Datasets");

    // The dataset form, as the browser lays it out: each case a checkbox beside its text (the
    // form's own styles apply), and nothing saved. Leaving it unchanged asks nothing.
    await page.getByRole("link", { name: "New dataset" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "New dataset" })).toBeVisible();
    const pick = page.getByRole("checkbox", { name: "Include small-digital-form" });
    await expect(pick).toBeVisible();
    expect((await pick.boundingBox())?.width).toBeLessThan(40);
    await expect(page.getByText("small-digital-form", { exact: true })).toBeVisible();
    expect((await page.getByText("small-digital-form", { exact: true }).boundingBox())?.width).toBeGreaterThan(80);
    await expectAccessible(page, "the dataset form");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Datasets" })).toBeVisible();
  });

  await test.step("Settings", async () => {
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expectAccessible(page, "Settings");
  });
});
