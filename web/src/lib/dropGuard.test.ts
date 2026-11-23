import { describe, expect, it } from "vitest";

import { installDropGuard } from "./dropGuard";

/** A drag event carrying `types`, as a browser sends it (jsdom has no DragEvent). */
const drag = (type: "dragover" | "drop", types: string[]) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, "dataTransfer", { value: { types } });
  return e;
};

describe("installDropGuard", () => {
  it("stops a file dropped outside a drop zone from opening in place of the app", () => {
    installDropGuard();
    installDropGuard(); // once only, however often called
    const over = drag("dragover", ["Files"]);
    const drop = drag("drop", ["Files"]);
    document.body.dispatchEvent(over);
    document.body.dispatchEvent(drop);
    expect(over.defaultPrevented).toBe(true);
    expect(drop.defaultPrevented).toBe(true);
  });

  it("leaves a drag that carries no file alone (text moved within a box)", () => {
    installDropGuard();
    const drop = drag("drop", ["text/plain"]);
    document.body.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(false);
  });
});
