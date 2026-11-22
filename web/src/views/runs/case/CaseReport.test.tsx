import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/api/client";
import type { EvalCase, FieldResult } from "@/api/types";
import { LabelsProvider } from "@/hooks/LabelsProvider";
import { hashParams } from "@/lib/address";
import { gateWords } from "@/lib/gateWords";
import { makeEvalCase, makeRunCase, makeRunMetrics } from "@/test/fixtures";

import { CaseReport } from "./CaseReport";

const field = (path: string, status: FieldResult["status"]): FieldResult => ({
  path,
  expected: "x",
  predicted: status === "correct" ? "x" : "y",
  status,
  similarity: 1,
  critical: false,
});

const kase = (statuses: FieldResult["status"][]): EvalCase =>
  makeEvalCase({
    id: "a",
    input: "a.pdf",
    passed: true,
    failures: [],
    regressions: [],
    metrics: { f1: 1, critical_accuracy: 1, correct: 1, wrong: 1, missing: 0, unexpected: 0 },
    fields: statuses.map((s, i) => field(`donor_details.f${i}`, s)),
    ops: undefined,
    review_quality: undefined,
  });

const now = kase(["wrong", "correct"]);
const before = kase(["correct", "correct"]); // the first field changed result
const selectedTab = () => screen.getByRole("tab", { selected: true }).textContent;

describe("CaseReport", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r?vs=b&case=a&view=changed"));

  it("opens a link to Changed once the compared run arrives, without rewriting the link", () => {
    const navSlot = document.body.appendChild(document.createElement("div")); // the sidebar's slot
    const props = { run: "r", evalCase: now, titles: null, navSlot };
    const { rerender } = render(<CaseReport {...props} />);
    // B is still loading: Mistakes is shown, but the URL still asks for Changed.
    expect(selectedTab()).toMatch(/^Mistakes/);
    expect(hashParams().get("view")).toBe("changed");

    rerender(<CaseReport {...props} previous={before} titles={{ now: "A", before: "B" }} />);
    expect(selectedTab()).toMatch(/^Changed/);
    expect(hashParams().get("view")).toBe("changed");
    navSlot.remove();
  });
});

describe("CaseReport sections", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r?case=a&view=all"));
  // Two trustee records: two sections everywhere, under the template's name for each.
  const groups = { donor_details: "Donor", "trustee_details[0]": "Trustee 1", "trustee_details[1]": "Trustee 2" };
  const paths = ["donor_details.surname", "trustee_details[0].surname", "trustee_details[1].surname"];
  const evalCase = { ...kase([]), fields: paths.map((p, i) => field(p, i === 2 ? "wrong" : "correct")) };

  it("gives each record its own row, outline entry and heading", () => {
    const slot = document.createElement("div");
    document.body.append(slot);
    render(
      <LabelsProvider template={{ groups }}>
        <CaseReport run="r" evalCase={evalCase} titles={null} navSlot={slot} />
      </LabelsProvider>,
    );
    const names = ["Donor", "Trustee 1", "Trustee 2"];
    const grid = within(screen.getByRole("group", { name: /^Field grid/ }));
    // Each section's cells are a group named by its row's label, in the form's order.
    const rowNames = grid
      .getAllByRole("group")
      .map((g) => document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent);
    expect(rowNames).toEqual(names);
    const outline = within(within(slot).getByRole("navigation", { name: "Sections of the form" }));
    expect(outline.getAllByRole("button").map((b) => names.find((n) => b.textContent?.startsWith(n)))).toEqual(names);
    expect(outline.getByRole("button", { name: /^Trustee 2/ }).title).toBe("1 mistake"); // its own count
    expect([...document.querySelectorAll("[data-section]")].map((h) => h.getAttribute("data-section"))).toEqual(names);
    // Trustee 2's cell is filed under Trustee 2.
    const trustee2 = grid.getByRole("group", { name: "Trustee 2" });
    expect(trustee2.querySelector('[data-cell="trustee_details[1].surname"]')).toBeTruthy();
    slot.remove();
  });
});

describe("CaseReport, All fields", () => {
  beforeEach(() => {
    history.replaceState(null, "", "/#/runs/r?case=a&view=all");
    vi.spyOn(api, "runCase").mockResolvedValue(makeRunCase());
  });
  // Three fields: one wrong (sent for review), one missing, one correct.
  const evalCase = makeEvalCase({
    ...kase([]),
    fields: [
      field("donor_details.a", "wrong"),
      field("donor_details.b", "missing"),
      field("donor_details.c", "correct"),
    ],
    metrics: { f1: 0.5, critical_accuracy: 1, correct: 1, wrong: 1, missing: 1, unexpected: 0 },
    ops: makeRunMetrics({ review: { flagged_paths: ["donor_details.a"] } }),
  });
  const shownPaths = () =>
    [...within(screen.getByRole("tabpanel")).getByRole("table").querySelectorAll("tr[data-path]")].map((r) =>
      r.getAttribute("data-path"),
    );
  const show = () => {
    const slot = document.body.appendChild(document.createElement("div"));
    render(<CaseReport run="r" evalCase={evalCase} titles={null} navSlot={slot} />);
    return slot;
  };

  it("lists the results ticked, and says so when none is", () => {
    show();
    expect(shownPaths()).toEqual(["donor_details.a", "donor_details.b", "donor_details.c"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /^correct/ }));
    expect(shownPaths()).toEqual(["donor_details.a", "donor_details.b"]);
    fireEvent.click(screen.getByRole("checkbox", { name: /^wrong/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^missing/ }));
    expect(screen.getByText("No fields with the selected results.")).toBeTruthy();
  });

  it("lists only the fields sent for review, and keeps that in the URL", () => {
    show();
    fireEvent.click(screen.getByRole("checkbox", { name: /sent for review only/ }));
    expect(shownPaths()).toEqual(["donor_details.a"]);
    expect(hashParams().get("review")).toBe("1");
  });

  it("jumps to a section from the sidebar's outline, showing every field again", () => {
    const slot = show();
    fireEvent.click(screen.getByRole("checkbox", { name: /^correct/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /sent for review only/ }));
    fireEvent.click(within(slot).getAllByRole("button", { name: /^Donor/ })[0]!);
    expect(shownPaths()).toHaveLength(3);
    expect(screen.getByRole<HTMLInputElement>("checkbox", { name: /sent for review only/ }).checked).toBe(false);
    slot.remove();
  });

  it("switches to the page view and back, the view kept in the URL", async () => {
    show();
    fireEvent.click(screen.getByRole("tab", { name: "On the page" }));
    expect(hashParams().get("view")).toBe("page");
    expect(await screen.findByRole("button", { name: /Next mistake/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Field map" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /^Mistakes/ }));
    expect(hashParams().get("view")).toBe("mistakes");
    expect(shownPaths()).toEqual(["donor_details.a", "donor_details.b"]);
  });
});

describe("CaseReport gate", () => {
  beforeEach(() => history.replaceState(null, "", "/#/runs/r?case=a"));

  it("reads out the gate in full beside its checks, not only in a title", () => {
    const limits = { min_f1: 0.95, min_critical_accuracy: 1, require_schema_valid: true, max_silent_errors: null };
    const slot = document.body.appendChild(document.createElement("div"));
    render(<CaseReport run="r" evalCase={{ ...now, thresholds: limits }} titles={null} navSlot={slot} />);
    const full = gateWords(limits).full;
    expect(full).toContain("output schema-valid"); // which the checks themselves leave out when it passed
    const words = screen.getByText(`(the gate in full: ${full})`);
    expect(words.className).toBe("sr-only");
    expect(words.parentElement?.textContent).toMatch(/^Gate: F1 ≥ 95%/); // beside the checks it spells out
    slot.remove();
  });

  it("adds nothing when the run recorded no limits", () => {
    const slot = document.body.appendChild(document.createElement("div"));
    render(<CaseReport run="r" evalCase={{ ...now, thresholds: undefined }} titles={null} navSlot={slot} />);
    expect(screen.queryByText(/the gate in full/)).toBeNull();
    slot.remove();
  });
});
