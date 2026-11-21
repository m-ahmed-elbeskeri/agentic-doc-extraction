import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import type { EvalCase, FieldResult } from "../../../api/types";
import { LabelsProvider } from "../../../hooks/useLabels";
import { hashParams } from "../../../lib/address";
import { makeEvalCase } from "../../../test/fixtures";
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
