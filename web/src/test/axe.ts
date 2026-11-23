/** axe as the App tests run it: moderate, serious and critical violations, plus WCAG 2.5.3 (label in
 *  name). Minor ones are left out: they are advice (an empty table header in a decorative column, say). */
import axe from "axe-core";

/** WCAG 2.5.3 (label in name), which axe checks only with layout (in the browser test): a
 *  control named by aria-label must have its visible text in that name. */
function namesHidingText(): string[] {
  // As axe compares them: letters, digits and spaces only (a "⌖" icon is not text to say).
  const norm = (t: string) =>
    t
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const visible = (el: Element): string => {
    let text = "";
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) text += n.textContent ?? "";
      else if (n instanceof Element && !n.classList.contains("sr-only") && n.getAttribute("aria-hidden") !== "true")
        text += visible(n);
    }
    return text;
  };
  return [
    ...document.querySelectorAll(
      "button[aria-label], a[aria-label], [role=tab][aria-label], [role=button][aria-label]",
    ),
  ]
    .map((el) => ({ label: norm(el.getAttribute("aria-label") ?? ""), text: norm(visible(el)) }))
    .filter(({ label, text }) => text && !label.includes(text))
    .map(({ label, text }) => `"${text}" is not in its name "${label}"`);
}

export async function violations(): Promise<string[]> {
  const result = await axe.run(document.body, {
    resultTypes: ["violations"],
    rules: {
      "color-contrast": { enabled: false }, // needs layout: the browser test checks it
      // "All content in landmarks" is about a whole page; a test that draws one component has none.
      // The browser test checks it on every real page.
      region: { enabled: false },
    },
  });
  return [
    ...result.violations
      .filter((v) => v.impact === "moderate" || v.impact === "serious" || v.impact === "critical")
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
    ...namesHidingText(),
  ];
}
