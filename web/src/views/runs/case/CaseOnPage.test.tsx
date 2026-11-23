import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, ApiError, CASE_REPORTS_NOT_KEPT } from "@/api/client";
import type { Field, FieldResult } from "@/api/types";
import { makeEvalCase, makeReport, makeRunCase, makeRunMetrics } from "@/test/fixtures";

import { CaseOnPage } from "./CaseOnPage";
import type { CaseLens } from "./CaseReport";
import type { PageChoice } from "./caseViewState";

/** The case report's lens, with nothing flagged or focused unless the test says. */
const lens = (patch: Partial<CaseLens> = {}): CaseLens => ({
  silent: new Set(),
  flagged: new Set(),
  focus: null,
  onSelect: () => {},
  onPage: () => {},
  ...patch,
});

const placed = (path: string, page: number): Field => ({
  path,
  value: "v",
  raw: "v",
  confidence: 0.9,
  source: "ocr",
  page,
  bbox: [0.1, 0.1, 0.2, 0.2],
  kind: "text",
  notes: [],
});
const result = (path: string, status: FieldResult["status"]): FieldResult => ({
  path,
  expected: "v",
  predicted: "v",
  status,
  similarity: 1,
  critical: false,
});

// A wrong field on page 1 and a correct one on page 2.
const evalCase = makeEvalCase({
  id: "a",
  fields: [result("donor_details.name", "wrong"), result("donor_details.dob", "correct")],
});
const report = makeRunCase({
  input: "a.pdf",
  pages: [1, 2].map((number) => ({ number, width: 100, height: 140, text_layer: true, sections: [] })),
  report: makeReport({
    issues: [],
    unread: [],
    fields: [placed("donor_details.name", 1), placed("donor_details.dob", 2)],
    metrics: makeRunMetrics({ review: { flagged_paths: [] } }),
  }),
});

/** The page view inside a stand-in for the case report, which keeps its choices as the reducer's
 *  "pageView" action does: with the field focused when they were made. */
function OnPage({ focus }: { focus: string | null }) {
  const [choice, setChoice] = useState<PageChoice | null>(null);
  return (
    <CaseOnPage
      run="r"
      evalCase={evalCase}
      order={["donor_details.name"]}
      lens={lens({ focus })}
      choice={choice}
      onChoose={(page, scope) => setChoice({ focus, page, scope })}
    />
  );
}
const onPage = (focus: string | null) => <OnPage focus={focus} />;
const pageHeading = () => screen.getByRole("heading", { level: 3 }).textContent;

describe("CaseOnPage", () => {
  beforeEach(() => {
    vi.spyOn(api, "runCase").mockResolvedValue(report);
  });

  it("opens on the first page with a mistake", async () => {
    render(onPage(null));
    await screen.findByRole("heading", { name: "Page 1" });
  });

  it("follows the focused field to its page, once the positions have loaded", async () => {
    render(onPage("donor_details.dob")); // picked before the report arrives
    await screen.findByRole("heading", { name: "Page 2" });
    // A correct field is listed too: the list switches from "Not correct" to All.
    expect(screen.getByRole("radio", { name: "All" })).toHaveAttribute("aria-checked", "true");
  });

  it("moves to the page of a field picked later, but leaves a page turned by hand alone", async () => {
    const { rerender } = render(onPage("donor_details.name"));
    await screen.findByRole("heading", { name: "Page 1" });
    rerender(onPage("donor_details.dob"));
    expect(pageHeading()).toBe("Page 2");
    fireEvent.click(screen.getByRole("button", { name: /^Page 1/ }));
    expect(pageHeading()).toBe("Page 1");
    rerender(onPage("donor_details.dob")); // the same focus: the page stays where it was turned
    expect(pageHeading()).toBe("Page 1");
  });

  it("loads the case's report once, however often the view is opened", async () => {
    const { unmount } = render(onPage(null));
    await screen.findByRole("heading", { name: "Page 1" });
    unmount();
    render(onPage(null));
    screen.getByRole("heading", { name: "Page 1" }); // at once, from the cache
    expect(api.runCase).toHaveBeenCalledTimes(1);
  });

  it("draws another run of the case unscored: its values and the labels, no right or wrong", async () => {
    render(
      <CaseOnPage run="r" evalCase={evalCase} repeat={3} order={[]} lens={lens()} choice={null} onChoose={() => {}} />,
    );
    await screen.findByRole("heading", { name: "Page 1, run 3" });
    expect(api.runCase).toHaveBeenCalledWith({ run: "r", caseId: "a", repeat: 3 }, expect.anything());
    // The shown run's results are not this run's: no mistake steps, no "Not correct" list, no status.
    expect(screen.queryByRole("button", { name: /mistake/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Not correct" })).toBeNull();
    const row = document.querySelector('[data-path="donor_details.name"]')!;
    expect(row.textContent).not.toMatch(/wrong/);
    expect(row.textContent).toMatch(/Expected v/);
    expect(screen.queryByText(/with no place on the page/)).toBeNull();
  });

  it("says a run predates per-case reports by the server's code, not its wording", async () => {
    vi.spyOn(api, "runCase").mockRejectedValue(new ApiError(404, {}, CASE_REPORTS_NOT_KEPT, "gone"));
    render(onPage(null));
    await screen.findByText(/made before runs kept field positions/);
  });
});

describe("CaseOnPage, stepping through mistakes", () => {
  // Two wrong fields, one on each page.
  const twoWrong = makeEvalCase({
    id: "a",
    fields: [result("donor_details.name", "wrong"), result("donor_details.dob", "wrong")],
  });
  function Stepping({ evalCase: c = twoWrong }: { evalCase?: typeof twoWrong }) {
    const [focus, setFocus] = useState<string | null>(null);
    const [choice, setChoice] = useState<PageChoice | null>(null);
    return (
      <CaseOnPage
        run="r"
        evalCase={c}
        order={c.fields.filter((f) => f.status !== "correct").map((f) => f.path)}
        lens={lens({ focus, onSelect: setFocus })}
        choice={choice}
        onChoose={(page, scope) => setChoice({ focus, page, scope })}
      />
    );
  }
  beforeEach(() => {
    vi.spyOn(api, "runCase").mockResolvedValue(report);
  });

  it("steps with the buttons and with J and K, showing the field and what was expected", async () => {
    render(<Stepping />);
    await screen.findByRole("heading", { name: "Page 1" });
    screen.getByText("2 mistakes");
    fireEvent.click(screen.getByRole("button", { name: /Next mistake/ }));
    screen.getByText("Mistake 1 of 2");
    expect(pageHeading()).toBe("Page 1");
    // Only from inside the view: on the page body, J does nothing (WCAG 2.1.4).
    fireEvent.keyDown(document.body, { key: "j" });
    screen.getByText("Mistake 1 of 2");
    const next = screen.getByRole("button", { name: /Next mistake/ });
    fireEvent.keyDown(next, { key: "j" });
    screen.getByText("Mistake 2 of 2");
    expect(pageHeading()).toBe("Page 2");
    screen.getByText(/, expected/);
    fireEvent.keyDown(next, { key: "k", ctrlKey: true }); // a modified key is the browser's
    screen.getByText("Mistake 2 of 2");
    fireEvent.keyDown(next, { key: "k" });
    screen.getByText("Mistake 1 of 2");
    fireEvent.click(screen.getByRole("button", { name: /Previous mistake/ }));
    screen.getByText(/Mistake \d of 2/); // stays at an end or wraps, never loses it
  });

  it("turns the step buttons off when no mistake sits on a page, keeping them focusable", async () => {
    const allRight = makeEvalCase({ id: "a", fields: [result("donor_details.name", "correct")] });
    render(<Stepping evalCase={allRight} />);
    await screen.findByText("No mistakes on the pages");
    const next = screen.getByRole("button", { name: /Next mistake/ });
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(next.hasAttribute("disabled")).toBe(false);
    fireEvent.click(next);
    screen.getByText("No mistakes on the pages");
  });

  it("says why the report could not be loaded, in the server's words", async () => {
    vi.spyOn(api, "runCase").mockRejectedValue(new ApiError(500, "disk full"));
    render(<Stepping />);
    await screen.findByText(/disk full/);
  });
});
