// `npm run e2e:mock` only: a form with unsaved changes asks before Back leaves it, in a real browser
// (history and the native confirm dialog behave as they do for users, unlike jsdom).
import { expect, test } from "@playwright/test";

test("asks before Back leaves a dataset form with changes, stays on no, leaves on yes", async ({ page }) => {
  await page.goto("/#/datasets");
  await page.getByRole("link", { name: "New dataset" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New dataset" })).toBeVisible();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Unsaved name");

  // Stay: the form, its URL and what was typed are all still there.
  const asked: string[] = [];
  page.once("dialog", (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await page.goBack();
  await expect(page).toHaveURL(/#\/datasets\/new$/);
  await expect(name).toHaveValue("Unsaved name");
  expect(asked).toEqual(["Discard your changes to this dataset?"]);

  // Leave: one question, then the list.
  page.once("dialog", (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Datasets" })).toBeVisible();
  expect(asked).toHaveLength(2); // asked once per Back, never twice
});
