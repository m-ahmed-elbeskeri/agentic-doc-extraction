import type { Page } from "@playwright/test";

/** Presses Tab until `reached()` says focus is where it should be, at most `most` times. Fails with
 *  where focus ended up, rather than leaving a loop to run out silently. */
export async function tabUntil(page: Page, reached: () => Promise<boolean>, what: string, most = 40): Promise<void> {
  for (let presses = 0; presses < most; presses++) {
    if (await reached()) return;
    await page.keyboard.press("Tab");
  }
  if (await reached()) return;
  const at = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return "nothing";
    const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
    return `<${el.tagName.toLowerCase()}> "${name}"`;
  });
  throw new Error(`Tab did not reach ${what} in ${most} presses; focus is on ${at}`);
}
