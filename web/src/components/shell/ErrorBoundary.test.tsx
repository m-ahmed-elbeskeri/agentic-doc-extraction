import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ErrorBoundary } from "./ErrorBoundary";

// React reports the caught error on the console as well: keep the test output clean.
beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));

function Page({ fail }: { fail: boolean }) {
  if (fail) throw new Error("cannot read properties of undefined");
  return <p>The page</p>;
}

describe("ErrorBoundary", () => {
  it("shows the error, a Reload button and other pages to go to instead of a blank app", () => {
    history.replaceState(null, "", "/#/runs/a");
    render(
      <ErrorBoundary resetKey="runs/a">
        <Page fail />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert").textContent).toContain("cannot read properties of undefined");
    // Not to Runs: Runs is what failed.
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["#/playground"]);
    screen.getByRole("button", { name: "Reload" });
  });

  it("tries the page again in place, keeping the address, and shows it once it draws", () => {
    let broken = true;
    function Flaky() {
      if (broken) throw new Error("not yet");
      return <p>Drawn</p>;
    }
    render(
      <ErrorBoundary resetKey="runs/a">
        <Flaky />
      </ErrorBoundary>,
    );
    screen.getByRole("heading", { name: "This page failed" });
    broken = false;
    const at = window.location.href;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    screen.getByText("Drawn");
    expect(window.location.href).toBe(at);
  });

  it("offers Runs when another page failed", () => {
    history.replaceState(null, "", "/#/settings");
    render(
      <ErrorBoundary resetKey="settings/">
        <Page fail />
      </ErrorBoundary>,
    );
    expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual(["Go to Playground", "Go to Runs"]);
  });

  it("draws the page again once the route changes", () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="runs/a">
        <Page fail />
      </ErrorBoundary>,
    );
    rerender(
      <ErrorBoundary resetKey="runs/a">
        <Page fail={false} />
      </ErrorBoundary>,
    );
    expect(screen.queryByText("The page")).toBeNull(); // the same page: still the error
    rerender(
      <ErrorBoundary resetKey="runs/b">
        <Page fail={false} />
      </ErrorBoundary>,
    );
    screen.getByText("The page");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
