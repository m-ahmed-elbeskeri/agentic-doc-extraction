import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Field, FieldResult, Issue } from "../../api/types";
import { FieldEntry } from "./FieldEntry";
import type { Context } from "./panelState";

const PATH = "donor_details.surname";
const field = (patch: Partial<Field> = {}): Field => ({
  path: PATH,
  value: "Dee",
  raw: "Dce",
  confidence: 0.62,
  source: "vlm_extractor:claude-x",
  page: 2,
  bbox: null,
  kind: "text",
  notes: [],
  ...patch,
});
const issue = (severity: Issue["severity"], code: string, message: string): Issue => ({
  path: PATH,
  severity,
  code,
  message,
  agent: "validation",
});
const wrong: FieldResult = {
  path: PATH,
  expected: "Doe",
  predicted: "Dee",
  status: "wrong",
  similarity: 0.6,
  critical: false,
};

/** What the panels know about the field: its checks, most severe first, and the rest by flag. */
const ctx = (patch: Partial<Context> = {}): Context => ({
  checks: new Map([
    [PATH, [issue("warning", "LOW_CONFIDENCE", "read with low confidence"), issue("info", "OCR", "re-read")]],
  ]),
  quarantined: new Set(),
  truth: new Map(),
  flagged: new Set([PATH]),
  ...patch,
});

function entry(props: { f?: Field; c?: Context; selected?: boolean; allChecks?: boolean } = {}) {
  const onSelect = vi.fn();
  const onAllChecks = vi.fn();
  const onArrows = vi.fn();
  render(
    <FieldEntry
      field={props.f ?? field()}
      ctx={props.c ?? ctx()}
      selected={props.selected ?? false}
      tabStop
      allChecks={props.allChecks ?? false}
      onAllChecks={onAllChecks}
      onSelect={onSelect}
      onArrows={onArrows}
    />,
  );
  return { onSelect, onAllChecks, onArrows, row: screen.getByRole("button", { expanded: props.selected ?? false }) };
}

describe("FieldEntry", () => {
  it("is picked by a click, Enter or Space, and passes the list's arrow keys on", () => {
    const { onSelect, onArrows, row } = entry();
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "Enter" });
    fireEvent.keyDown(row, { key: " " });
    expect(onSelect).toHaveBeenCalledTimes(3);
    expect(onSelect).toHaveBeenCalledWith(PATH);
    fireEvent.keyDown(row, { key: "ArrowDown" });
    expect(onArrows).toHaveBeenCalledTimes(3); // every key pressed goes to the list first
    expect(row.textContent).toContain("low confidence"); // why it was sent for review
    expect(row.getAttribute("tabindex")).toBe("0");
  });

  it("shows what ground truth expected, and that no check flagged a mistake", () => {
    entry({ c: ctx({ truth: new Map([[PATH, wrong]]), flagged: new Set() }), selected: true });
    expect(screen.getByText("wrong")).toBeTruthy(); // the tag on the row
    expect(screen.getByText(/and no check flagged it/)).toBeTruthy();
    expect(screen.getByText(/Read by VLM extractor \(claude-x\)/).textContent).toContain("raw reading Dce");
  });

  it("lists the first check until asked for the rest, which does not pick the field again", () => {
    const { onAllChecks, onSelect } = entry({ selected: true });
    expect(screen.getByText("read with low confidence")).toBeTruthy();
    expect(screen.queryByText("re-read")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "and 1 more check" }));
    expect(onAllChecks).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    cleanup();
    entry({ selected: true, allChecks: true });
    expect(screen.getByText("re-read")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /more check/ })).toBeNull();
  });

  it("says when nothing was read, and when a value was kept out of the output", () => {
    entry({ f: field({ missing: true, value: null }), selected: true });
    expect(screen.getByText("not read")).toBeTruthy();
    expect(screen.getByText(/nothing was read from it/)).toBeTruthy();
    cleanup();
    entry({ c: ctx({ quarantined: new Set([PATH]) }) });
    expect(screen.getByText("not in output")).toBeTruthy();
  });
});
