import { afterEach, describe, expect, it, vi } from "vitest";

import { writeParams } from "./address";
import { leaveGuards } from "./leaveGuards";
import { go } from "./routes";

const { add: guardLeaving, mayLeave, allowNext: allowLeaving } = leaveGuards;

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
const guard = (question: string) => cleanups.push(guardLeaving(question));
/** The user's answer to the prompt: true leaves, false stays. */
const answer = (leave: boolean) => vi.spyOn(window, "confirm").mockReturnValue(leave);

describe("leaveGuards", () => {
  it("lets the app leave with no guard set, asking nothing", () => {
    const confirm = answer(false);
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks once for every part with changes, all their questions in one prompt", () => {
    const confirm = answer(false);
    guard("Discard your changes to this dataset?");
    guard("Discard your changes to this label?");
    guard("Discard your changes to this label?"); // the same question from another part: once
    expect(mayLeave()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      "Discard your changes to this dataset?\n\nDiscard your changes to this label?",
    );
  });

  it("forgets a guard once it is cleaned up, leaving the others", () => {
    const confirm = answer(true);
    const done = guardLeaving("Discard the first?");
    guard("Discard the second?");
    done();
    expect(mayLeave()).toBe(true);
    expect(confirm).toHaveBeenCalledWith("Discard the second?");
  });

  it("keeps a link in the app from being followed when the answer is stay", () => {
    answer(false);
    guard("Discard?");
    const link = document.body.appendChild(Object.assign(document.createElement("a"), { href: "#/runs" }));
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    link.remove();
  });

  it("puts back the page's URL as it was last written when Back is answered with stay", () => {
    answer(false);
    history.replaceState(null, "", "/#/datasets/a.yaml");
    history.pushState(null, "", "/#/datasets/a.yaml?case=x");
    guard("Discard?");
    writeParams({ edit: "1" }); // the form changes the URL after the guard was set
    history.replaceState(null, "", "/#/datasets/a.yaml"); // Back has moved
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(window.location.hash).toBe("#/datasets/a.yaml?case=x&edit=1");
  });

  it("asks once per navigation: go() asks, and the move it makes is not asked about again", async () => {
    const confirm = answer(true);
    history.replaceState(null, "", "/#/datasets/new");
    guard("Discard?");
    go("#/datasets");
    await new Promise((r) => setTimeout(r, 0)); // the hash change and its popstate
    expect(window.location.hash).toBe("#/datasets");
    expect(confirm).toHaveBeenCalledTimes(1);
    // A later Back is a navigation of its own: asked again.
    history.replaceState(null, "", "/#/datasets/new");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("does not ask after allowLeaving(), for one navigation of any kind", () => {
    const confirm = answer(false);
    history.replaceState(null, "", "/#/datasets/new?edit=1");
    guard("Discard?");
    allowLeaving(); // the form asked itself, or saved
    history.replaceState(null, "", "/#/datasets/new"); // as history.back() lands
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(window.location.hash).toBe("#/datasets/new"); // not put back
    expect(confirm).not.toHaveBeenCalled();
    expect(mayLeave("#/runs")).toBe(false); // the next one asks again
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
