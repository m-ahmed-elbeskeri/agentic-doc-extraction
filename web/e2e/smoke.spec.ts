// One offline pass against a real server: extract a sample, evaluate the smoke dataset, open its run and the dataset
// form. Every page gets axe (serious/critical fail); one path is by keyboard alone: the skip link, the result's
// tabs (arrows along, Tab into the panel). Adds an "e2e smoke" run to reports.
import { expect, test } from "@playwright/test";

import { expectAccessible } from "./axe";

const SAMPLE = "DataExtractionSmallForTest.pdf";
const PROFILE = "offline.yaml";
const LABEL = "e2e smoke";

test("extract a sample, evaluate the smoke dataset, open the run", async ({ page }) => {
  await test.step("the Playground: extract a sample", async () => {
    await page.goto("/#/playground");
    await expect(page.getByRole("heading", { level: 1, name: "Playground" })).toBeVisible();
    await expectAccessible(page, "the Playground");

    await page.getByRole("combobox", { name: "or use a sample" }).selectOption(SAMPLE);
    await page.getByRole("combobox", { name: "Pipeline profile" }).selectOption(PROFILE);
    await page.getByRole("button", { name: "Extract", exact: true }).click();
    await expect(page.getByRole("tab", { name: /Fields/ })).toBeVisible({ timeout: 3 * 60_000 });
    await expect(page.getByRole("img", { name: /page 1/ })).toBeVisible();
    await expect(page).toHaveURL(/#\/playground\?job=/);
    await expectAccessible(page, "the Playground with a result");
  });

  await test.step("by keyboard: the skip link, then the result's tabs", async () => {
    // After a reload (which also shows the URL restores the result), focus starts at the top.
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
    // Back to Fields, then Tab leaves the tabs (one Tab stop) for what the panel holds.
    await page.keyboard.press("ArrowLeft");
    await expect(fieldsTab).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Tab");
    const inPanel = await page.evaluate(
      () => document.activeElement?.closest("[role=tabpanel]") !== null && document.activeElement !== document.body,
    );
    expect(inPanel, "Tab from the selected tab goes into its panel").toBe(true);
  });

  await test.step("Evaluate: the smoke dataset, to its run", async () => {
    await page.getByRole("link", { name: "Evaluate" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Evaluate" })).toBeVisible();
    await expectAccessible(page, "Evaluate");
    await page.getByRole("combobox", { name: "Dataset" }).selectOption("smoke.yaml");
    await page.getByRole("combobox", { name: "Pipeline profile" }).selectOption(PROFILE);
    await page.getByRole("textbox", { name: "Run label" }).fill(LABEL);
    await page.getByRole("button", { name: "Run evaluation", exact: true }).click();

    await expect(page).toHaveURL(/#\/runs\/[^?]+/, { timeout: 4 * 60_000 });
    await expect(page.getByRole("heading", { level: 1, name: LABEL })).toBeVisible();
    await expect(page.getByText(/(Passes|Fails) its .* gates/)).toBeVisible();
    await expectAccessible(page, "the run's Summary");
  });

  await test.step("the run: a case on its pages", async () => {
    // With one case the table is "Every metric"; the case's name opens its pages.
    await page.getByRole("tab", { name: /Every metric|Case by case/ }).click();
    await page.getByRole("link", { name: "Small digital form" }).click();
    await expect(page).toHaveURL(/tab=fields.*view=page|view=page.*tab=fields/);
    await expect(page.getByRole("complementary", { name: "Cases and sections" })).toBeVisible();
    await expect(page.getByRole("img", { name: /page 1/ })).toBeVisible();
    await expectAccessible(page, "a case on its pages");

    // By keyboard: the case's view tabs, drawn in the sidebar on the right, come before the case in
    // the page, so Tab from the selected one goes on into the case it shows (WCAG 2.4.3).
    const viewTab = page.getByRole("tablist", { name: "Show" }).getByRole("tab", { selected: true });
    await viewTab.focus();
    const panelId = await viewTab.getAttribute("aria-controls");
    expect(panelId).toBeTruthy();
    const panelFollows = await viewTab.evaluate((tab, id) => {
      const panel = document.getElementById(id!);
      return Boolean(panel && tab.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING);
    }, panelId);
    expect(panelFollows, "the case comes after its view tabs in the page").toBe(true);
    const inCase = () =>
      page.evaluate((id) => Boolean(document.getElementById(id!)?.contains(document.activeElement)), panelId);
    for (let i = 0; i < 40 && !(await inCase()); i++) await page.keyboard.press("Tab");
    expect(await inCase(), "Tab from the selected view tab reaches the case it shows").toBe(true);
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

    // Layout: each case a narrow checkbox beside its text (form styles apply). Leaving it unchanged asks nothing.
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
