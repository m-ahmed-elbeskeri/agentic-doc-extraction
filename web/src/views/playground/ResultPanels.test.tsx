import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import type { ExtractResponse, Issue } from "@/api/types";
import { createPlaygroundStore, PlaygroundStoreContext } from "@/session/playgroundStore";
import { makeExtract, makeField, makeReport } from "@/test/fixtures";

import type { PanelView } from "./panelState";
import { contextOf, INITIAL_VIEW } from "./panelState";
import { ResultPanels } from "./ResultPanels";

const fields = [
  makeField({ path: "donor_details.surname", value: "Smith", page: 1, notes: [] }),
  makeField({ path: "donor_details.forenames", value: "Ann", page: 2, notes: [] }),
];
const issues: Issue[] = [
  { path: "donor_details.surname", severity: "warning", code: "ODD", message: "an odd name", agent: "validation" },
];
const pages = [1, 2].map((number) => ({ number, width: 1, height: 1.4, text_layer: false, sections: [] }));
const result: ExtractResponse = makeExtract({
  run_id: "run 1",
  pages,
  golden: null,
  report: { ...makeReport(), fields, issues },
});

beforeEach(() => vi.spyOn(api, "datasets").mockResolvedValue([]));

/** The panels with their view held as the Playground holds it; the last view and selections are kept. */
function panels({ previous = false, start = INITIAL_VIEW }: { previous?: boolean; start?: PanelView } = {}) {
  const seen: { view: PanelView } = { view: start };
  const onSelect = vi.fn();
  function Holder() {
    const [view, setView] = useState(start);
    seen.view = view;
    return (
      <ResultPanels
        result={result}
        previous={previous}
        view={view}
        setView={setView}
        fields={fields}
        ctx={contextOf(result)}
        onSelect={onSelect}
        sectionRef={() => {}}
      />
    );
  }
  render(
    <PlaygroundStoreContext.Provider value={createPlaygroundStore()}>
      <Holder />
    </PlaygroundStoreContext.Provider>,
  );
  return { seen, onSelect, user: userEvent.setup() };
}

const tab = (name: RegExp) => screen.getByRole("tab", { name });
const panel = () => screen.getByRole("tabpanel");

describe("ResultPanels", () => {
  it("shows the page and a tab per panel, with the counts of fields and checks, on Fields", () => {
    panels();
    const section = screen.getByRole("region", { name: "Result" });
    expect(section.className).not.toContain("is-previous");
    expect(screen.getByRole<HTMLImageElement>("img", { name: "page 1" }).getAttribute("src")).toBe(
      "/api/runs/run%201/pages/1",
    );
    const tabs = within(screen.getByRole("tablist", { name: "Result" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Fields2", "Checks1", "JSON", "Ground truth"]);
    expect(tab(/^Fields/).getAttribute("aria-selected")).toBe("true");
    // The panel is labelled by the tab it shows, and the tabs say they control it.
    expect(panel().getAttribute("aria-labelledby")).toBe(tab(/^Fields/).id);
    expect(tab(/^Checks/).getAttribute("aria-controls")).toBe(panel().id);
    expect(within(panel()).getByRole("radiogroup", { name: "Which fields" })).toBeTruthy();
  });

  it("switches panels, the one shown following the tab picked", async () => {
    const { seen, user } = panels();
    await user.click(tab(/^Checks/));
    expect(seen.view.tab).toBe("issues");
    expect(panel().getAttribute("aria-labelledby")).toBe(tab(/^Checks/).id);
    expect(within(panel()).getByText("an odd name")).toBeTruthy();
    await user.click(tab(/^JSON/));
    expect(within(panel()).getByRole("button", { name: "Copy" })).toBeTruthy();
    await user.click(tab(/^Ground truth/));
    expect(within(panel()).getByText("No ground truth for this file")).toBeTruthy();
    expect(within(panel()).getByRole("button", { name: "Save as a labelled case" })).toBeTruthy();
    await user.click(tab(/^Fields/));
    expect(within(panel()).getByRole("radiogroup", { name: "Which fields" })).toBeTruthy();
  });

  it("selects a check's field, keeping the Checks tab", async () => {
    const { onSelect, user } = panels({ start: { ...INITIAL_VIEW, tab: "issues" } });
    await user.click(within(panel()).getByRole("button", { name: /surname/i }));
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.surname", { keepTab: true });
  });

  it("opens a check's field, without keeping the tab", async () => {
    const { onSelect, user } = panels({ start: { ...INITIAL_VIEW, tab: "issues", selected: "donor_details.surname" } });
    await user.click(within(panel()).getByRole("button", { name: "Open field" }));
    expect(onSelect).toHaveBeenLastCalledWith("donor_details.surname");
  });

  it("turns the page, dropping the note on why it opened there, and widens the list to every page", async () => {
    const { seen, user } = panels({ start: { ...INITIAL_VIEW, openNote: "first page with a field to review" } });
    await user.click(screen.getByRole("button", { name: /^Page 2/ }));
    expect(seen.view).toMatchObject({ page: 2, openNote: null });
    expect(screen.getByRole<HTMLImageElement>("img", { name: "page 2" }).getAttribute("src")).toBe(
      "/api/runs/run%201/pages/2",
    );
    await user.click(screen.getByRole("radio", { name: /^All pages/ }));
    expect(seen.view.scope).toBe("all");
  });

  it("dims the last result while a new extraction runs", () => {
    panels({ previous: true });
    expect(screen.getByRole("region", { name: "Result" }).className).toContain("is-previous");
  });
});
