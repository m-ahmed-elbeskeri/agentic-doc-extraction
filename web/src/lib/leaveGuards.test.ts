import { afterEach, describe, expect, it, vi } from "vitest";

import { writeParams } from "./address";
import { leaveGuards } from "./leaveGuards";
import { go } from "./routes";

const { add: guardLeaving, mayLeave, allowNext: allowLeaving } = leaveGuards;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
const guard = (stay: () => boolean) => cleanups.push(guardLeaving(stay));

describe("leaveGuards", () => {
  it("lets the app leave with no guard set", () => {
    expect(mayLeave()).toBe(true);
  });

  it("asks every guard set, and stays when any says so", () => {
    const first = vi.fn(() => false);
    const second = vi.fn(() => true);
    guard(first);
    guard(second);
    expect(mayLeave()).toBe(false);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("forgets a guard once it is cleaned up, leaving the others", () => {
    const stays = vi.fn(() => true);
    const done = guardLeaving(stays);
    guard(() => false);
    done();
    expect(mayLeave()).toBe(true);
    expect(stays).not.toHaveBeenCalled();
  });

  it("keeps a link in the app from being followed while a guard says stay", () => {
    guard(() => true);
    const link = document.body.appendChild(Object.assign(document.createElement("a"), { href: "#/runs" }));
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    link.remove();
  });

  it("puts back the page's URL as it was last written when Back is answered with stay", () => {
    history.replaceState(null, "", "/#/datasets/a.yaml");
    history.pushState(null, "", "/#/datasets/a.yaml?case=x");
    guard(() => true);
    writeParams({ edit: "1" }); // the form changes the URL after the guard was set
    history.replaceState(null, "", "/#/datasets/a.yaml"); // Back has moved
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(window.location.hash).toBe("#/datasets/a.yaml?case=x&edit=1");
  });

  it("asks a guard once per navigation: go() asks, and the move it makes is not asked about again", async () => {
    history.replaceState(null, "", "/#/datasets/new");
    const stay = vi.fn(() => false);
    guard(stay);
    go("#/datasets");
    await new Promise((r) => setTimeout(r, 0)); // the hash change and its popstate
    expect(window.location.hash).toBe("#/datasets");
    expect(stay).toHaveBeenCalledTimes(1);
    // A later Back is a navigation of its own: asked again.
    history.replaceState(null, "", "/#/datasets/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(stay).toHaveBeenCalledTimes(2);
  });

  it("does not ask after allowLeaving(), for one navigation of any kind", () => {
    history.replaceState(null, "", "/#/datasets/new?edit=1");
    const stay = vi.fn(() => true);
    guard(stay);
    allowLeaving(); // the form asked itself, or saved
    history.replaceState(null, "", "/#/datasets/new"); // as history.back() lands
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(window.location.hash).toBe("#/datasets/new"); // not put back
    expect(stay).not.toHaveBeenCalled();
    expect(mayLeave("#/runs")).toBe(false); // the next one asks again
    expect(stay).toHaveBeenCalledTimes(1);
  });
});
