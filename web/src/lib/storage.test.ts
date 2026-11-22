import { describe, expect, it, vi } from "vitest";

import { isRecord, readSession, writeSession } from "./storage";

const isNote = (v: unknown): v is { note: string } => isRecord(v) && typeof v.note === "string";

describe("session storage", () => {
  it("reads back a value of its version and shape, and drops any other", () => {
    writeSession("k", 1, { note: "hi" });
    expect(readSession("k", 1, isNote)).toEqual({ note: "hi" });
    expect(readSession("k", 2, isNote)).toBeNull(); // another version: dropped
    expect(sessionStorage.getItem("k")).toBeNull();
  });

  it("reads nothing, and throws nothing, when storage refuses to drop a bad value", () => {
    sessionStorage.setItem("k", "{not json");
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readSession("k", 1, isNote)).toBeNull();
  });
});
