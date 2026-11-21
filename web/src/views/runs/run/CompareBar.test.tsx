import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { writeParams } from "../../../lib/address";
import { makeEvalResult, makeRunSummary } from "../../../test/fixtures";
import { CompareBar } from "./CompareBar";

beforeEach(() => history.replaceState(null, "", "/#/runs/a?vs=b&tab=fields"));

const result = (name: string) => makeEvalResult({ name, strategy: "rules", passed: true, cases: [], config: {} });
const runs = [
  makeRunSummary({ name: "a", strategy: "rules", created: "2026-01-01T10:00:00", passed: true, config: {} }),
  makeRunSummary({ name: "b", strategy: "rules", created: "2026-01-02T10:00:00", passed: true, config: {} }),
];

describe("CompareBar", () => {
  it("builds its links from the address as it is now, keeping the case report's state", () => {
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="b" compare={result("b")} />);
    const swap = () => screen.getByRole("link", { name: "Swap A and B" }).getAttribute("href");
    expect(swap()).toBe("#/runs/b?vs=a&tab=fields");
    act(() => writeParams({ case: "c1", view: "page" })); // the case report changes the URL
    expect(swap()).toBe("#/runs/b?vs=a&tab=fields&case=c1&view=page");
    expect(screen.getByRole("link", { name: "Stop comparing" }).getAttribute("href")).toBe(
      "#/runs/a?tab=fields&case=c1&view=page",
    );
  });

  it("keeps the case shown across a swap, though the address does not name it yet", () => {
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="b" compare={result("b")} shownCase="c2" />);
    expect(screen.getByRole("link", { name: "Swap A and B" }).getAttribute("href")).toBe(
      "#/runs/b?vs=a&tab=fields&case=c2",
    );
  });

  it("lists the CI baselines apart, as the server marks them, whatever their names", () => {
    const listed = [
      ...runs,
      makeRunSummary({ name: "baseline:rules", baseline: true }),
      makeRunSummary({ name: "baseline-like", baseline: false }),
    ];
    render(<CompareBar run={result("a")} name="a" runs={listed} vs={null} compare={null} />);
    const group = (label: string) =>
      [...document.querySelectorAll(`optgroup[label="${label}"] option`)].map((o) => o.getAttribute("value"));
    expect(group("Baselines")).toEqual(["baseline:rules"]);
    expect(group("Runs")).toEqual(["b", "baseline-like"]);
  });

  it("says when the compared run cannot be loaded, with a way to stop comparing", () => {
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="gone" compare={null} error="unknown run 'gone'" />);
    expect(screen.getByRole("alert").textContent).toBe("Cannot compare with gone: unknown run 'gone'");
    expect(screen.getByRole("link", { name: "Stop comparing" }).getAttribute("href")).toBe("#/runs/a?tab=fields");
    expect(screen.queryByRole("link", { name: "Swap A and B" })).toBeNull();
  });

  it("says when the runs to compare with could not be loaded", () => {
    render(<CompareBar run={result("a")} name="a" runs={[]} runsError="502 Bad Gateway" vs={null} compare={null} />);
    expect(screen.getByRole("status").textContent).toBe("Could not load the runs to compare with: 502 Bad Gateway");
  });
});
