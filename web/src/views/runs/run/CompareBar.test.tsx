import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { writeParams } from "@/lib/address";
import { runTitle } from "@/lib/labels";
import { makeEvalResult, makeRunSummary } from "@/test/fixtures";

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

describe("CompareBar choosing", () => {
  const picker = () => screen.getByRole<HTMLSelectElement>("combobox", { name: "Compare with" });

  it("offers every other run, never this one, and opens the comparison with the one chosen", async () => {
    history.replaceState(null, "", "/#/runs/a?tab=fields");
    const user = userEvent.setup();
    render(<CompareBar run={result("a")} name="a" runs={runs} vs={null} compare={null} />);
    expect(picker().value).toBe("");
    const options = within(picker()).getAllByRole("option");
    expect(options.map((o) => o.getAttribute("value"))).toEqual(["", "b"]);
    expect(options[1]?.textContent).toMatch(/^b · offline · .+ · passes$/);
    expect(screen.queryByRole("link", { name: "Swap A and B" })).toBeNull();
    await user.selectOptions(picker(), "b");
    expect(window.location.hash).toBe("#/runs/a?vs=b&tab=fields");
  });

  it("stops comparing when 'no other run' is chosen", async () => {
    const user = userEvent.setup();
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="b" compare={result("b")} />);
    expect(picker().value).toBe("b");
    await user.selectOptions(picker(), "");
    expect(window.location.hash).toBe("#/runs/a?tab=fields");
  });

  it("names A and B, B's verdict, and the settings that differ, with a swap and a stop", () => {
    const here = makeEvalResult({ name: "a", strategy: "rules", passed: true, cases: [], config: { model: "m1" } });
    const there = makeEvalResult({
      name: "b",
      strategy: "rules",
      passed: false,
      cases: [],
      config: { label: "Night run", model: "m2" },
    });
    render(<CompareBar run={here} name="a" runs={runs} vs="b" compare={there} />);
    const info = document.querySelector("dl");
    expect(info?.textContent).toContain("BNight run (fails its gates)");
    expect(info?.textContent).toContain("modelm1 in A, m2 in B");
    expect(screen.getByRole("link", { name: "Swap A and B" }).getAttribute("href")).toBe("#/runs/b?vs=a&tab=fields");
    expect(screen.getByRole("link", { name: "Stop comparing" }).getAttribute("href")).toBe("#/runs/a?tab=fields");
    expect(screen.queryByText(/Judged against different gates/)).toBeNull(); // the same pipeline: the same gates
  });

  it("says when B was not gated, and warns that runs of different pipelines face different gates", () => {
    const there = makeEvalResult({ name: "b", strategy: "vlm", passed: false, gated: false, cases: [], config: {} });
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="b" compare={there} />);
    expect(document.querySelector("dl")?.textContent).toContain("(not gated)");
    expect(screen.getByText(/Judged against different gates/).textContent).toBe(
      "Judged against different gates (offline and vision model): compare the figures, not the pass/fail badges.",
    );
  });

  it("offers nothing to swap or stop while a run not in the list is still loading", () => {
    // A hand-edited address: `vs` names a run the list does not have, and no answer has come yet.
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="gone" compare={null} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(picker().value).toBe("gone"); // the choice the address makes, by its name until it loads
  });

  it("still compares with a loaded run the list does not have, and lets it be stopped from the picker", async () => {
    const user = userEvent.setup();
    history.replaceState(null, "", "/#/runs/a?vs=old");
    render(<CompareBar run={result("a")} name="a" runs={runs} vs="old" compare={result("old")} />);
    expect(screen.getByRole("link", { name: "Swap A and B" }).getAttribute("href")).toBe("#/runs/old?vs=a");
    expect(picker().value).toBe("old"); // shown as chosen, not as "no other run"
    expect(picker().selectedOptions[0]?.textContent).toBe(runTitle(result("old")));
    await user.selectOptions(picker(), "b");
    expect(window.location.hash).toBe("#/runs/a?vs=b");
  });
});
