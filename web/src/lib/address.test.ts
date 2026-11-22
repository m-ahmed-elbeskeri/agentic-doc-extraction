import { afterEach, describe, expect, it, vi } from "vitest";

import { guardLeaving, mayLeave, writeParams } from "./address";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
const guard = (stay: () => boolean) => cleanups.push(guardLeaving(stay));

describe("guardLeaving", () => {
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
});
